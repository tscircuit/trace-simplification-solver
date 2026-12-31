# HDMI input breakout TMDS_D2P mst2 own-via overlap

This is the traced simplification input for the TMDS_D2P mst2 hop of the HDMI
input breakout board (hdmi-capture-breakout, ISSUES.md A5). The board DRC
reports `PCB trace "TMDS_D2P" shorts to itself, bypassing part of its
length-matched route` after the route is simplified.

The input was replayed from the board's autorouter phase on
`tscircuit-autorouter` main and reduced to five routes and one obstacle. The
reduction keeps the D2P mst2 route, the nearby TMDS hops that block the safer
path, and one top-layer pad at (1.250126, -1.932816). The fixture is 2.2 kB
gzipped.

On the current simplifier, the route keeps two vias and the shortcut passes
0.00907 mm inside the copper of a via it does not terminate on. The via and
trace are 0.3 mm and 0.15 mm.

## Provenance

- Board: HDMI input breakout, 0.15 mm TMDS traces, 0.5 mm maximum pair skew.
- Source stage: captured from the autorouter `traceSimplificationSolver` stage
  input for the D2P mst2 hop.
- Reduction: greedy route and obstacle removal while preserving the negative
  own-via copper gap.

## Run

```sh
bun test tests/repros/hdmi-d2-mst2-own-via.test.ts --timeout 120000
```
