export function listenToTrackpad(surface, { signal, canMove, pan, zoom }) {
  const options = { passive: false, signal };
  let gestureScale;

  surface.addEventListener("wheel", event => {
    event.preventDefault();
    if (!canMove()) return;
    const { deltaX, deltaY, deltaMode } = event;
    const unit = deltaMode === 1 ? 16 : deltaMode === 2 ? surface.clientHeight : 1;
    if (event.ctrlKey) {
      if (gestureScale === undefined && deltaY) {
        zoom(Math.exp(-deltaY * unit * .01), event.clientX, event.clientY);
      }
    } else if (deltaX || deltaY) pan(deltaX * unit, deltaY * unit);
  }, options);

  // Safari can send cumulative gesture scales in place of Ctrl+wheel.
  surface.addEventListener("gesturestart", event => {
    event.preventDefault();
    gestureScale = 1;
  }, options);
  surface.addEventListener("gesturechange", event => {
    event.preventDefault();
    if (gestureScale === undefined || !(event.scale > 0)) return;
    const factor = event.scale / gestureScale;
    gestureScale = event.scale;
    if (factor !== 1 && canMove()) zoom(factor, event.clientX, event.clientY);
  }, options);
  surface.addEventListener("gestureend", event => {
    event.preventDefault();
    gestureScale = undefined;
  }, options);
}
