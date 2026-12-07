// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { HoldLever } from '../src/ui/HoldLever';

// Drive requestAnimationFrame from fake timers so the hold duration is deterministic.
function fakeFrames() {
  vi.useFakeTimers();
  vi.stubGlobal(
    'requestAnimationFrame',
    (cb: FrameRequestCallback) => setTimeout(() => cb(performance.now()), 16) as unknown as number,
  );
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('HoldLever', () => {
  it('confirms only after a full keyboard hold', () => {
    fakeFrames();
    const onConfirm = vi.fn();
    render(<HoldLever label="Approve" onConfirm={onConfirm} durationMs={300} />);
    const lever = screen.getByRole('button', { name: /approve \(press and hold\)/i });
    fireEvent.keyDown(lever, { key: ' ' });
    act(() => void vi.advanceTimersByTime(150));
    fireEvent.keyUp(lever, { key: ' ' }); // released early
    act(() => void vi.advanceTimersByTime(500));
    expect(onConfirm).not.toHaveBeenCalled();

    fireEvent.keyDown(lever, { key: 'Enter' });
    act(() => void vi.advanceTimersByTime(400));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('does nothing when disabled', () => {
    fakeFrames();
    const onConfirm = vi.fn();
    render(<HoldLever label="Approve" onConfirm={onConfirm} durationMs={100} disabled />);
    fireEvent.keyDown(screen.getByRole('button'), { key: ' ' });
    act(() => void vi.advanceTimersByTime(500));
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
