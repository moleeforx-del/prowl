// Keep the prey hidden throughout a return journey, including pauses in scrolling.
export function createPreyVisibility(initialY) {
  let lastY = initialY;
  let returning = false;
  return (y, { back, speed, facing }) => {
    if (Math.abs(y - lastY) > 0.5) {
      returning = y < lastY;
      lastY = y;
    }
    return !returning && !back && speed >= -0.05 && facing > 0.99;
  };
}
