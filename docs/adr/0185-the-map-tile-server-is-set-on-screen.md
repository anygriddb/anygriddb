# 0185 — The map's tile server is set on screen, never by a token

- Status: Accepted
- Date: 2026-12-02
- Amends: [0086](0086-administration-api.md) (an administration API, with tokens of its own that give no proof)

## Context

0086 let a token of the administration API change the settings of the
instance's running, the map's tiles among them. A token gives no proof
(0073), and opens no base. Yet the tile server is asked for the tiles
under every map the instance's people open, and so learns which places
they look at (0068): where a table's rows are, a map at a time. A token
that changes it, a leaked one included, points those questions at a
server of its choosing.

## Decision

- **The tile server and its credit leave `API_SETTING_KEYS`.** They are
  changed in Administration, with the proof, as who gets in and what the
  instance says of itself are. A token that sends them is answered
  `admin_token_setting`, naming the setting, and nothing of its change
  is kept.
- What a token may change is the rest of 0086's list: maintenance, the
  banner, the default language, the upload size, the update check and
  the alerts' thresholds.

## Consequences

- A script that set the tiles with a token is refused: the CHANGELOG
  says so under Breaking.
- A setting that decides where people's browsers send what they look at
  is no token's, as one that decides who gets in is not: a setting added
  later is weighed against both.
