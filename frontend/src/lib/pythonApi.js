const PYTHON_API_URL = (import.meta.env.VITE_PYTHON_API_URL || '').replace(/\/+$/, '');

export function isPythonApiConfigured() {
  return Boolean(PYTHON_API_URL);
}

/**
 * Fetches from the FastAPI service with automatic cold-start wake-up retries.
 * Render free web services sleep after ~15 minutes idle and may take 20-50s to wake.
 */
async function fetchWithWakeupRetry(path, options = {}, { onWakingUp, maxAttempts = 4 } = {}) {
  if (!PYTHON_API_URL) {
    throw new Error('VITE_PYTHON_API_URL is not configured.');
  }

  const url = `${PYTHON_API_URL}${path}`;
  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const slowTimer = setTimeout(() => {
      if (onWakingUp) {
        onWakingUp('Waking up the search & share service (free Render server may take ~30s)...');
      }
    }, 2500);

    const timeoutTimer = setTimeout(() => controller.abort(), 30000);

    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
      });
      clearTimeout(slowTimer);
      clearTimeout(timeoutTimer);

      // Render returns 502/503 while booting; retry after short wait
      if ((response.status === 502 || response.status === 503) && attempt < maxAttempts) {
        if (onWakingUp) {
          onWakingUp(
            `Waking up the search & share service (attempt ${attempt + 1}/${maxAttempts})...`
          );
        }
        await new Promise((r) => setTimeout(r, 4000));
        continue;
      }

      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const err = new Error(data.detail || `Request failed (${response.status})`);
        err.status = response.status;
        throw err;
      }

      return data;
    } catch (err) {
      clearTimeout(slowTimer);
      clearTimeout(timeoutTimer);
      lastError = err;

      // Do not retry 4xx client errors (401, 403, 404, 422)
      if (err.status && err.status >= 400 && err.status < 500) {
        throw err;
      }

      if (attempt < maxAttempts) {
        if (onWakingUp) {
          onWakingUp(
            `Waking up the search & share service (attempt ${attempt + 1}/${maxAttempts})...`
          );
        }
        await new Promise((r) => setTimeout(r, 3500));
      }
    }
  }

  throw lastError || new Error('Could not reach the Python service.');
}

export async function indexPdfFile(fileId, accessToken, onWakingUp) {
  return fetchWithWakeupRetry(
    '/index',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ file_id: fileId }),
    },
    { onWakingUp }
  );
}

export async function fetchPublicShare(token, onWakingUp) {
  return fetchWithWakeupRetry(`/share/${encodeURIComponent(token)}`, { method: 'GET' }, { onWakingUp });
}
