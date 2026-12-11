import { pickMainRearCameraId } from './cameraSelect';

/**
 * Web-only photo capture using getUserMedia, using the rear camera selected
 * in Settings → Camera (falls back to auto-detected main lens, then to
 * facingMode: 'environment'). Returns a base64-encoded JPEG (no data: prefix)
 * or null if cancelled / failed.
 */
export async function captureSessionPhotoWeb(): Promise<string | null> {
  const deviceId = await pickMainRearCameraId();

  let stream: MediaStream | null = null;
  if (deviceId) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          deviceId: { exact: deviceId },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      });
    } catch {
      stream = null;
    }
  }
  if (!stream) {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'environment',
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
      });
    } catch {
      return null;
    }
  }

  try {
    const t = stream.getVideoTracks()[0];
    await t?.applyConstraints({
      advanced: [{ focusMode: 'continuous' } as any, { zoom: 1 } as any],
    });
  } catch {
    // ignore
  }

  return new Promise<string | null>((resolve, reject) => {
    let settled = false;
    let readyTimeout: ReturnType<typeof setTimeout> | undefined;
    const previousFocus = document.activeElement;
    const cleanup = () => {
      clearTimeout(readyTimeout);
      stream?.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      overlay.remove();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
    const finish = (photo: string | null, error?: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve(photo);
    };

    const overlay = document.createElement('div');
    overlay.style.cssText =
      'position:fixed;top:0;left:0;right:0;width:100vw;height:100dvh;z-index:2147483647;background:#000;display:flex;flex-direction:column;padding-top:env(safe-area-inset-top);';
    // Modal dialogs disable pointer events on body. The camera must remain
    // interactive and inside the active dialog's focus / interaction boundary.
    overlay.style.pointerEvents = 'auto';
    overlay.addEventListener('pointerdown', (event) => event.stopPropagation());
    overlay.addEventListener('touchstart', (event) => event.stopPropagation());

    const video = document.createElement('video');
    video.autoplay = true;
    video.playsInline = true;
    video.muted = true;
    video.srcObject = stream;
    video.style.cssText = 'flex:1;width:100%;min-height:0;object-fit:contain;background:#000;';
    overlay.appendChild(video);

    const bar = document.createElement('div');
    bar.style.cssText =
      'display:flex;gap:12px;justify-content:space-between;align-items:center;padding:16px 16px max(16px, env(safe-area-inset-bottom)) 16px;background:#000;flex-shrink:0;';

    const cancelBtn = document.createElement('button');
    cancelBtn.textContent = 'Cancel';
    cancelBtn.style.cssText =
      'padding:12px 20px;border-radius:8px;border:2px solid #fff;background:transparent;color:#fff;font-size:16px;font-weight:600;';
    cancelBtn.onclick = () => {
      finish(null);
    };

    const captureBtn = document.createElement('button');
    captureBtn.textContent = 'Capture';
    captureBtn.style.cssText =
      'padding:14px 28px;border-radius:8px;border:2px solid #fff;background:#fff;color:#000;font-size:16px;font-weight:700;';
    captureBtn.disabled = true;
    const checkReady = () => {
      if (settled || !video.videoWidth || !video.videoHeight) return;
      clearTimeout(readyTimeout);
      captureBtn.disabled = false;
    };
    video.addEventListener('loadedmetadata', checkReady);
    video.addEventListener('loadeddata', checkReady);
    video.addEventListener('canplay', checkReady);
    video.addEventListener('playing', checkReady);
    captureBtn.onclick = () => {
      if (settled || captureBtn.disabled) return;
      try {
        const w = video.videoWidth;
        const h = video.videoHeight;
        if (!w || !h) {
          captureBtn.disabled = true;
          return;
        }
        captureBtn.disabled = true;
        captureBtn.textContent = 'Capturing…';
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Could not capture the photo. Please try again.');
        }
        ctx.drawImage(video, 0, 0, w, h);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
        const base64 = dataUrl.replace(/^data:image\/[a-z]+;base64,/, '');
        finish(base64);
      } catch (error) {
        finish(null, error instanceof Error ? error : new Error('Could not capture the photo. Please try again.'));
      }
    };

    bar.appendChild(cancelBtn);

    // Torch toggle if supported by the active lens
    try {
      const track = stream?.getVideoTracks()[0];
      const caps: any = track?.getCapabilities?.();
      if (caps?.torch) {
        let on = false;
        const torchBtn = document.createElement('button');
        torchBtn.textContent = 'Torch';
        torchBtn.style.cssText =
          'padding:12px 20px;border-radius:8px;border:2px solid #fff;background:transparent;color:#fff;font-size:16px;font-weight:600;';
        torchBtn.onclick = async () => {
          on = !on;
          try {
            await track?.applyConstraints({ advanced: [{ torch: on } as any] });
            torchBtn.style.background = on ? '#fff' : 'transparent';
            torchBtn.style.color = on ? '#000' : '#fff';
          } catch {
            // ignore
          }
        };
        bar.appendChild(torchBtn);
      }
    } catch {
      // ignore
    }

    bar.appendChild(captureBtn);
    overlay.appendChild(bar);
    const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"]'));
    const activeDialog = dialogs[dialogs.length - 1];
    (activeDialog || document.body).appendChild(overlay);
    cancelBtn.focus();
    readyTimeout = setTimeout(() => {
      finish(null, new Error('The camera did not start. Please close it and try again.'));
    }, 20_000);
    void video.play().then(checkReady).catch(() => {
      finish(null, new Error('The camera could not play. Please check camera permission and try again.'));
    });
  });
}
