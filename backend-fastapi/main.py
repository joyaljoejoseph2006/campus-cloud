import io
import os
from typing import Optional

import jwt
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from jwt import PyJWKClient
from pydantic import BaseModel
from pypdf import PdfReader
from supabase import Client, create_client

load_dotenv()

SUPABASE_URL = os.getenv("SUPABASE_URL", "").rstrip("/")
SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
SUPABASE_JWT_SECRET = os.getenv("SUPABASE_JWT_SECRET", "")
ALLOWED_ORIGINS_RAW = os.getenv("ALLOWED_ORIGINS", "http://localhost:5173")

ALLOWED_ORIGINS = [
    origin.strip().rstrip("/")
    for origin in ALLOWED_ORIGINS_RAW.split(",")
    if origin.strip()
]

app = FastAPI(title="CampusCloud Python Service", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS or ["http://localhost:5173"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

_supabase_admin: Optional[Client] = None
_jwks_client: Optional[PyJWKClient] = None


def get_supabase_admin() -> Client:
    global _supabase_admin
    if not SUPABASE_URL or not SUPABASE_SERVICE_ROLE_KEY:
        raise HTTPException(
            status_code=500,
            detail="Server missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.",
        )
    if _supabase_admin is None:
        _supabase_admin = create_client(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)
    return _supabase_admin


def get_jwks_client() -> PyJWKClient:
    global _jwks_client
    if _jwks_client is None:
        jwks_url = f"{SUPABASE_URL}/auth/v1/.well-known/jwks.json"
        _jwks_client = PyJWKClient(jwks_url, cache_jwk_set=True, lifespan=300)
    return _jwks_client


def verify_supabase_token(authorization: Optional[str] = Header(default=None)) -> str:
    """Verify the caller's Supabase JWT via JWKS or JWT secret and return user_id (sub)."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Missing Bearer access token.")

    token = authorization.split(" ", 1)[1].strip()
    if not token:
        raise HTTPException(status_code=401, detail="Empty access token.")

    try:
        header = jwt.get_unverified_header(token)
        alg = header.get("alg", "")

        if alg.startswith("HS"):
            if not SUPABASE_JWT_SECRET:
                raise HTTPException(
                    status_code=500,
                    detail="HS256 token received, but SUPABASE_JWT_SECRET is not configured.",
                )
            payload = jwt.decode(
                token,
                SUPABASE_JWT_SECRET,
                algorithms=[alg],
                audience="authenticated",
            )
        else:
            signing_key = get_jwks_client().get_signing_key_from_jwt(token)
            payload = jwt.decode(
                token,
                signing_key.key,
                algorithms=[alg] if alg else ["ES256", "RS256"],
                audience="authenticated",
            )
    except HTTPException:
        raise
    except jwt.PyJWTError as exc:
        raise HTTPException(status_code=401, detail=f"Invalid or expired token: {exc}") from exc
    except Exception as exc:
        raise HTTPException(status_code=401, detail=f"Token verification failed: {exc}") from exc

    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(status_code=401, detail="Token missing subject claim.")
    return user_id


def _fetch_single_row(res) -> Optional[dict]:
    if not res or not getattr(res, "data", None):
        return None
    if isinstance(res.data, list):
        return res.data[0] if res.data else None
    return res.data if isinstance(res.data, dict) else None


def _extract_signed_url(signed) -> Optional[str]:
    if not signed:
        return None
    if isinstance(signed, dict):
        data = signed.get("data") if isinstance(signed.get("data"), dict) else {}
        return (
            signed.get("signedURL")
            or signed.get("signedUrl")
            or signed.get("signed_url")
            or data.get("signedURL")
            or data.get("signedUrl")
            or data.get("signed_url")
        )
    return (
        getattr(signed, "signed_url", None)
        or getattr(signed, "signedURL", None)
        or getattr(signed, "signedUrl", None)
    )


class IndexRequest(BaseModel):
    file_id: str


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/share/{token}")
def resolve_share(token: str):
    """Resolve an active drive share token into a ~60s signed download URL."""
    sb = get_supabase_admin()

    share_res = (
        sb.table("shares")
        .select(
            "id, active, file_id, files(id, file_name, mime_type, size_bytes, bucket_id, storage_path, scope)"
        )
        .eq("token", token)
        .limit(1)
        .execute()
    )

    share_row = _fetch_single_row(share_res)
    if not share_row or not share_row.get("active"):
        raise HTTPException(
            status_code=404,
            detail="Share link not found or has been turned off by the owner.",
        )

    raw_files = share_row.get("files")
    file_info = raw_files[0] if isinstance(raw_files, list) and raw_files else raw_files
    if not isinstance(file_info, dict) or file_info.get("scope") != "drive":
        raise HTTPException(status_code=404, detail="Shared file is unavailable.")

    bucket_id = file_info.get("bucket_id")
    storage_path = (file_info.get("storage_path") or "").lstrip("/")
    if not bucket_id or not storage_path:
        raise HTTPException(status_code=404, detail="Shared file storage metadata is missing.")

    expires_in = 60
    try:
        signed = sb.storage.from_(bucket_id).create_signed_url(storage_path, expires_in)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Failed to create signed URL: {exc}") from exc

    download_url = _extract_signed_url(signed)
    if not download_url:
        raise HTTPException(status_code=500, detail="Could not generate signed URL.")

    return {
        "file_name": file_info["file_name"],
        "mime_type": file_info.get("mime_type"),
        "size_bytes": file_info.get("size_bytes"),
        "download_url": download_url,
        "expires_in": expires_in,
    }


@app.post("/index")
def index_pdf(body: IndexRequest, user_id: str = Depends(verify_supabase_token)):
    """Extract text page-by-page from a PDF in Storage and store rows in file_pages."""
    sb = get_supabase_admin()

    # 1. Ensure caller is an approved user
    prof_res = (
        sb.table("profiles")
        .select("id, role, status")
        .eq("id", user_id)
        .limit(1)
        .execute()
    )
    profile = _fetch_single_row(prof_res)
    if not profile or profile.get("status") != "approved":
        raise HTTPException(status_code=403, detail="Approved user account required.")

    # 2. Fetch target file metadata
    file_res = (
        sb.table("files")
        .select("id, owner_id, scope, class_id, bucket_id, storage_path, file_name, mime_type")
        .eq("id", body.file_id)
        .limit(1)
        .execute()
    )
    file_row = _fetch_single_row(file_res)
    if not file_row:
        raise HTTPException(status_code=404, detail="File record not found.")

    # 3. Verify caller has permission to index this file
    scope = file_row["scope"]
    is_admin = profile.get("role") == "administrator"
    if scope == "drive":
        if file_row["owner_id"] != user_id and not is_admin:
            raise HTTPException(status_code=403, detail="Not authorized to index this file.")
    elif scope == "note":
        is_owner = file_row["owner_id"] == user_id
        is_class_teacher = False
        if not (is_owner or is_admin):
            mem_res = (
                sb.table("class_members")
                .select("member_role")
                .eq("class_id", file_row["class_id"])
                .eq("user_id", user_id)
                .limit(1)
                .execute()
            )
            mem_row = _fetch_single_row(mem_res)
            is_class_teacher = bool(mem_row and mem_row.get("member_role") == "teacher")
        if not (is_owner or is_admin or is_class_teacher):
            raise HTTPException(status_code=403, detail="Not authorized to index this class note.")
    else:
        raise HTTPException(status_code=400, detail="Unsupported file scope.")

    # 4. Check PDF type
    mime = (file_row.get("mime_type") or "").lower()
    fname = (file_row.get("file_name") or "").lower()
    if mime != "application/pdf" and not fname.endswith(".pdf"):
        sb.table("files").update({"index_status": "not_applicable"}).eq("id", body.file_id).execute()
        return {"status": "not_applicable", "pages_indexed": 0, "message": "Only PDF files are indexed."}

    # 5. Download PDF bytes and extract text page by page
    try:
        storage_path = (file_row["storage_path"] or "").lstrip("/")
        pdf_bytes = sb.storage.from_(file_row["bucket_id"]).download(storage_path)
        reader = PdfReader(io.BytesIO(pdf_bytes))

        pages_to_insert = []
        for idx, page in enumerate(reader.pages, start=1):
            raw_text = page.extract_text() or ""
            clean_text = raw_text.replace("\x00", "").strip()
            if clean_text:
                pages_to_insert.append(
                    {
                        "file_id": body.file_id,
                        "page_number": idx,
                        "extracted_text": clean_text,
                    }
                )
    except Exception as exc:
        sb.table("files").update({"index_status": "failed"}).eq("id", body.file_id).execute()
        raise HTTPException(status_code=422, detail=f"Failed to read PDF: {exc}") from exc

    # 6. Handle scanned / image-only PDFs with no text layer
    if not pages_to_insert:
        sb.table("file_pages").delete().eq("file_id", body.file_id).execute()
        sb.table("files").update({"index_status": "no_text"}).eq("id", body.file_id).execute()
        return {
            "status": "no_text",
            "pages_indexed": 0,
            "message": "No searchable text found in this PDF (scanned/image PDFs are not supported).",
        }

    # 7. Store extracted pages and mark file indexed
    sb.table("file_pages").delete().eq("file_id", body.file_id).execute()
    chunk_size = 50
    for i in range(0, len(pages_to_insert), chunk_size):
        sb.table("file_pages").insert(pages_to_insert[i : i + chunk_size]).execute()

    sb.table("files").update({"index_status": "indexed"}).eq("id", body.file_id).execute()
    return {"status": "indexed", "pages_indexed": len(pages_to_insert)}