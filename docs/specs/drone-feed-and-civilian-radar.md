# Demo Drone Feed and Civilian Patrol Radar

## Goal

Make the control-room incident video card clickable to open a clearly labeled animated mock aerial view, and show patrol-unit dots on the SOS screen radar.

## Safety and data rules

- The drone picture is generated locally in the dashboard and must be labeled SIMULATION; it is not a camera stream or evidence.
- The civilian radar dots are deterministic demo markers, labeled SIMULATED; do not imply live police positions or response.
- Do not add endpoints, change API contracts, or transmit drone commands.

## Verification

- Dashboard TypeScript production build succeeds; clicking the standby feed starts its animated SVG scene.
- Android debug build succeeds; radar remains visible during an active SOS and displays multiple patrol dots with simulation label.
