import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { captureSessionPhotoWeb } from '../webPhotoCapture';

vi.mock('../cameraSelect', () => ({ pickMainRearCameraId: vi.fn(async () => null) }));

let stop: ReturnType<typeof vi.fn>;
let ready: boolean;
let drawImage: ReturnType<typeof vi.fn>;

beforeEach(() => {
  ready = true;
  stop = vi.fn();
  drawImage = vi.fn();
  const track = { stop, applyConstraints: vi.fn(async () => {}), getCapabilities: () => ({}) };
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: vi.fn(async () => ({ getTracks: () => [track], getVideoTracks: () => [track] })),
  } });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockImplementation(() => ready ? 640 : 0);
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockImplementation(() => ready ? 480 : 0);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,cGhvdG8=');
});

afterEach(() => { cleanup(); document.body.replaceChildren(); vi.restoreAllMocks(); });

describe('existing web photo capture', () => {
  it('captures inside the open billed-task dialog instead of outside its interaction boundary', async () => {
    render(<Dialog open><DialogContent><DialogTitle>Billed tasks</DialogTitle></DialogContent></Dialog>);
    await screen.findByRole('dialog');
    const result = captureSessionPhotoWeb();
    const capture = await screen.findByRole('button', { name: 'Capture' });
    expect(screen.getByRole('dialog').contains(capture)).toBe(true);
    fireEvent.click(capture);
    expect(await result).toBe('cGhvdG8=');
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Capture' })).toBeNull();
  });

  it('waits for a video frame without discarding the camera', async () => {
    ready = false;
    const result = captureSessionPhotoWeb();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Capture' })).toBeDisabled());
    expect(stop).not.toHaveBeenCalled();
    ready = true;
    const video = document.querySelector('video');
    if (!video) throw new Error('Camera video missing');
    fireEvent.loadedData(video);
    const capture = screen.getByRole('button', { name: 'Capture' });
    expect(capture).not.toBeDisabled();
    fireEvent.click(capture);
    expect(await result).toBe('cGhvdG8=');
  });

  it('cancels and releases the camera without adding a photo', async () => {
    const result = captureSessionPhotoWeb();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(await result).toBeNull();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(drawImage).not.toHaveBeenCalled();
  });
});
