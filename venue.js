// Horizon 18 (the same constants as our seat-view renders): an 18 m dome, 180° coverage, its front spring line 1.2 m
// above the floor, tilted 15° toward the front; 10 unidirectional rows 1 m apart on a 20° rake, the front row
// 2.25 m ahead of the dome's centre; a seated eye 1.2 m above its row's platform, 0.15 m behind the row line.
// Frame: x = the audience's right, y = forward, z = up (metres). Rows count from 0 at the front.
export const D = 18, R = D / 2, SPRING_FRONT = 1.2, RAKE = 20, ROW_PITCH = 1, Y0 = -R * 0.25, ROWS = 10;
const rad = Math.PI / 180;

export function domeCentre(tiltDeg) {
  const springRear = SPRING_FRONT + D * Math.sin(tiltDeg * rad);
  return [0, 0, (SPRING_FRONT + springRear) / 2];
}

// the eye of a seat: row (may be fractional while walking), x metres right of the centre aisle line
export function seatEye(row, x) {
  return [x, -(Y0 + row * ROW_PITCH) - 0.15, row * ROW_PITCH * Math.tan(RAKE * rad) + 1.2];
}

// how far a row's seats reach to either side (the venue's layout: the shell less 0.8 m, less the side aisle)
export function rowHalfWidth(row) {
  const y = Y0 + row * ROW_PITCH;
  return Math.max(0, Math.sqrt(Math.max(0, (R - 0.8) ** 2 - y * y)) - 0.9);
}

export const SEATS = [
  {id: 'r8', label: 'Row 8, centre', row: 8, x: 0},
  {id: 'r8l', label: 'Row 8, 3 m left', row: 8, x: -3},
  {id: 'r4', label: 'Row 4, centre', row: 4, x: 0},
  {id: 'r9', label: 'Row 9 (back row), centre', row: 9, x: 0},
  {id: 'r0', label: 'Row 0 (front row), centre', row: 0, x: 0},
  {id: 'centre', label: 'Dome centre (the master’s own view)', centre: true},
];
