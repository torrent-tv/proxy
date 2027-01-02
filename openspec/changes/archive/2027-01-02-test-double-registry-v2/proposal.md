# Proxy committed test-double registry and cleanup on touch (#629)

Adopt the released canonical version 2 checker and the independently audited proxy inventory, so old unresolved replacements cannot remain silently when their test file changes. The checker verifies actual committed source and scope; independent review determines necessity, not the existence of arbitrary prose.

- **PV1:** exact canonical core (meta revision 694a13ae), required v2 in public transition mode and fixed local lexical/manual profiles in transition and index derivation. Complete actual immutable-parent inventory with all detected groups and known audit leads; pending is never approval.
- **PV2:** actual changed pending file requires disposition; exact unchanged files/renames are exempt. Existing component-slice and direct group checks remain. Manual CJS refusal preloader admitted but never parsed or executed; scope cannot be widened by registry data.
- **PV3:** actual PR-head range is checked after the no-real-torrent guard and before normal lint/tests; complete required CI and no-torrent test preloader stay mandatory. Pinned dev-only parser dependencies; no runtime package additions, no live HA or product behavior change. Normal reviewed patch publication and automatic add-on dependency release, without changing release workflows.
