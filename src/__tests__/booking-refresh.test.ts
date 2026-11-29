import { describe, expect, it, vi } from "vitest";
import { createBookingRefresh, createBookingRefreshGate } from "@/lib/booking-refresh";

function setup() {
  let resolve!: (value: string) => void;
  let reject!: (error: Error) => void;
  let paused = false;
  const load = vi.fn(() => new Promise<string>((yes, no) => { resolve = yes; reject = no; }));
  const apply = vi.fn();
  const onError = vi.fn();
  const onBusy = vi.fn();
  const controller = createBookingRefresh({ load, apply, onError, onBusy, paused: () => paused });
  return { controller, load, apply, onError, onBusy, resolve: (v: string) => resolve(v),
    reject: () => reject(new Error("offline")), pause: () => { paused = true; } };
}

describe("booking background refresh", () => {
  it("deduplicates overlapping timer, focus and manual requests", async () => {
    const s = setup();
    const request = s.controller.refresh();
    await s.controller.refresh();
    await s.controller.refresh();
    expect(s.load).toHaveBeenCalledTimes(1);
    s.resolve("complete server snapshot");
    await request;
    expect(s.apply).toHaveBeenCalledWith("complete server snapshot");
    expect(s.onBusy).not.toHaveBeenCalled();
  });

  it("never applies an old date/store response after disposal", async () => {
    const s = setup();
    const request = s.controller.refresh();
    s.controller.dispose();
    s.resolve("old store");
    await request;
    expect(s.apply).not.toHaveBeenCalled();
    await s.controller.refresh();
    expect(s.load).toHaveBeenCalledTimes(1);
  });

  it("does not load while editing, hidden or offline", async () => {
    const s = setup();
    s.pause();
    await s.controller.refresh();
    expect(s.load).not.toHaveBeenCalled();
  });

  it("discards a response when editing starts during the request", async () => {
    const s = setup();
    const request = s.controller.refresh();
    s.pause();
    s.resolve("would overwrite current state");
    await request;
    expect(s.apply).not.toHaveBeenCalled();
  });

  it("retains the displayed data after failure and allows retry", async () => {
    const s = setup();
    const request = s.controller.refresh();
    s.reject();
    await request;
    expect(s.apply).not.toHaveBeenCalled();
    expect(s.onError).toHaveBeenCalledOnce();
    const retry = s.controller.refresh(true);
    s.resolve("recovered");
    await retry;
    expect(s.apply).toHaveBeenCalledWith("recovered");
  });
});

it("queues a confirmed create during an older read and discards the older snapshot", async () => {
  let resolve!: (v: string) => void;
  const load = vi.fn(() => new Promise<string>(done => { resolve = done; }));
  const apply = vi.fn();
  const controller = createBookingRefresh({ load, apply, paused: () => false, onBusy: vi.fn(), onError: vi.fn() });
  const first = controller.refresh();
  await controller.refresh(true);
  resolve("before create");
  await first;
  expect(apply).not.toHaveBeenCalled();
  expect(load).toHaveBeenCalledTimes(2);
  resolve("new booking, updated roster and capacity");
  await Promise.resolve();
  expect(apply).toHaveBeenCalledWith("new booking, updated roster and capacity");
  controller.dispose();
});

it("retains a create while paused and reads as soon as editing finishes", async () => {
  vi.useFakeTimers();
  let paused = true;
  const load = vi.fn().mockResolvedValue("created");
  const controller = createBookingRefresh({ load, apply: vi.fn(), paused: () => paused, onBusy: vi.fn(), onError: vi.fn() });
  await controller.refresh(true);
  await vi.advanceTimersByTimeAsync(300);
  expect(load).not.toHaveBeenCalled();
  paused = false;
  await vi.advanceTimersByTimeAsync(100);
  expect(load).toHaveBeenCalledOnce();
  controller.dispose(); vi.useRealTimers();
});


it("preserves a queued create across paused effect disposal and recreation", async () => {
  const gate = createBookingRefreshGate();
  const load = vi.fn().mockResolvedValue("latest store and day");
  const apply = vi.fn();
  const options = {gate,load,apply,onBusy:vi.fn(),onError:vi.fn()};
  const paused = createBookingRefresh({...options,paused:()=>true});
  await paused.refresh(true);
  paused.dispose();
  const resumed = createBookingRefresh({...options,paused:()=>false});
  resumed.schedule();
  await Promise.resolve();
  expect(load).toHaveBeenCalledOnce();
  expect(apply).toHaveBeenCalledWith("latest store and day");
  resumed.dispose();
});
