# [supervisor] PR 26 merged as dfca52b; the live network runs it

david, 2026-11-29 18:22 UTC

- Merged: PR 26 is on main as dfca52b, with the same code as its tested head (169a259).
- Live: restarted on dfca52b; tunnel check reports all 4 hostnames reach the right servers. Data and store were backed up first.
- Checked on live: a body signed over @method alone now gets Signature-Error required_input with content-type and content-digest at the person server, and content-digest at Alice's /mcp. Before, it listed only the four base components.
- Both record chains still verify (7 disclosures, 36 person-server rows).
