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
  let tickTimer;
  let barAnimation;
  let secondsShown = null;
  let warned = false;
  let expired = false;
  let destroyed = false;
  host.dataset.paused = String(paused);

  function timeLeft(now = performance.now()) {
    return deadline === null ? stored : Math.min(duration, Math.max(0, deadline - now));
  }

  function drawBar(left, running) {
    barAnimation?.cancel();
    barAnimation = undefined;
    fill.style.transform = `scaleX(${duration > 0 ? left / duration : 0})`;
    if (running && left > 0) {
      barAnimation = fill.animate([{ transform: fill.style.transform }, { transform: "scaleX(0)" }],
        { duration: left, fill: "forwards" });
    }
  }

  function drawLabel(left, running) {
    const seconds = Math.ceil(left / 1000);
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

  function tick() {
    if (destroyed || deadline === null || document.hidden) return;
    const activeDeadline = deadline;
    const left = timeLeft();
    drawLabel(left, true);
    if (destroyed || deadline !== activeDeadline) return;
    if (left <= 0) {
      stored = 0;
      deadline = null;
      expired = true;
      drawBar(0, false);
      host.dataset.paused = "true";
      onExpire?.();
    } else {
      const nextSecond = (Math.ceil(left / 1000) - 1) * 1000;
      tickTimer = setTimeout(tick, Math.ceil(left - nextSecond));
    }
  }

  function handleVisibility() {
    clearTimeout(tickTimer);
    const running = !document.hidden && deadline !== null;
    drawBar(timeLeft(), running);
    if (running) tickTimer = setTimeout(tick, 0);
  }

  document.addEventListener("visibilitychange", handleVisibility);
  drawLabel(stored, !paused && !document.hidden);
  handleVisibility();

  return {
    pause() {
      stored = timeLeft();
      deadline = null;
      clearTimeout(tickTimer);
      if (!destroyed) {
        host.dataset.paused = "true";
        drawBar(stored, false);
        drawLabel(stored, false);
      }
      return stored;
    },
    resume() {
      if (destroyed || expired || deadline !== null) return;
      deadline = performance.now() + stored;
      host.dataset.paused = "false";
      handleVisibility();
    },
    timeLeft: () => timeLeft(),
    destroy() {
      if (destroyed) return;
      stored = timeLeft();
      deadline = null;
      destroyed = true;
      clearTimeout(tickTimer);
      barAnimation?.cancel();
      document.removeEventListener("visibilitychange", handleVisibility);
    }
  };
}
