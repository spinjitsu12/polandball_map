/**
 * An elapsed-time countdown. All inputs and timeLeft()/pause() results are in
 * milliseconds. onChange receives (remainingMs, displayedSeconds).
 */
export function mountQuestionTimer({
  host,
  duration = 20000,
  remaining = duration,
  onExpire,
  paused = false,
  onChange
}) {
  const value = document.createElement("span");
  value.className = "question-timer-value";
  value.setAttribute("role", "timer");
  value.setAttribute("aria-live", "off");

  const track = document.createElement("span");
  track.className = "question-timer-track";
  track.setAttribute("aria-hidden", "true");
  const fill = document.createElement("span");
  fill.className = "question-timer-fill";
  fill.style.transformOrigin = "left center";
  track.append(fill);

  const announcement = document.createElement("span");
  announcement.className = "question-timer-announcement";
  announcement.setAttribute("role", "status");
  announcement.style.cssText = "position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap;border:0";
  host.replaceChildren(value, track, announcement);

  let stored = Math.min(duration, Math.max(0, remaining));
  let deadline = paused ? null : performance.now() + stored;
  let frame = null;
  let secondsShown = null;
  let warned = false;
  let expired = false;
  let destroyed = false;
  host.dataset.paused = String(paused);

  function timeLeft(now = performance.now()) {
    return deadline === null ? stored : Math.min(duration, Math.max(0, deadline - now));
  }

  function draw(left, running) {
    fill.style.transform = `scaleX(${duration > 0 ? left / duration : 0})`;
    const seconds = Math.ceil(Math.round(left * 1000) / 1_000_000);
    if (!warned && running && seconds > 0 && seconds <= 5) {
      warned = true;
      announcement.textContent = `${seconds} ${seconds === 1 ? "second" : "seconds"} remaining.`;
    }
    if (seconds === secondsShown) return;
    secondsShown = seconds;
    value.textContent = `${seconds}s`;
    value.setAttribute("aria-label", `${seconds} ${seconds === 1 ? "second" : "seconds"} remaining`);
    host.dataset.urgent = String(seconds <= 5);
    onChange?.(left, seconds);
  }

  function stopFrame() {
    if (frame === null) return;
    cancelAnimationFrame(frame);
    frame = null;
  }

  function schedule() {
    if (!destroyed && !expired && deadline !== null && !document.hidden && frame === null) {
      frame = requestAnimationFrame(tick);
    }
  }

  function tick(now) {
    frame = null;
    if (destroyed || deadline === null || document.hidden) return;
    const activeDeadline = deadline;
    const left = timeLeft(now);
    draw(left, true);
    if (destroyed || deadline !== activeDeadline) return;
    if (left <= 0) {
      stored = 0;
      deadline = null;
      expired = true;
      host.dataset.paused = "true";
      onExpire?.();
    } else {
      schedule();
    }
  }

  function handleVisibility() {
    stopFrame();
    if (!document.hidden && deadline !== null && !destroyed) {
      tick(performance.now());
    }
  }

  document.addEventListener("visibilitychange", handleVisibility);
  draw(stored, !paused && !document.hidden);
  schedule();

  return {
    pause() {
      stored = timeLeft();
      deadline = null;
      stopFrame();
      if (!destroyed) {
        host.dataset.paused = "true";
        draw(stored, false);
      }
      return stored;
    },
    resume() {
      if (destroyed || expired || deadline !== null) return;
      deadline = performance.now() + stored;
      host.dataset.paused = "false";
      schedule();
    },
    timeLeft: () => timeLeft(),
    destroy() {
      if (destroyed) return;
      stored = timeLeft();
      deadline = null;
      destroyed = true;
      stopFrame();
      document.removeEventListener("visibilitychange", handleVisibility);
    }
  };
}
