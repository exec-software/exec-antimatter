# Particle release checklist

- Compare the [source archive](djinn.md) from two clean checkouts of the
  same revision. Check file modes, the manual, the fixture and the license.
- Record the compiler, nil-shell and optional nil-web revisions. Run the
  pure, wire and pseudo-terminal checks. Review any regenerated manual.
- Confirm that `ask` still writes plain text and an interrupted interactive
  session returns the terminal to its original state.
- Update `VERSION` and the package manifest together when the client version
  changes. Review the [supported features](../README.md#state) before release.
