"""Boss adapters.

One module per implemented boss. core/ never names a boss; it is this registry that
binds a boss id to the code that knows its table shapes. Adding a boss means adding a
spec under bosses/<id>/, a module here, and a dashboard tab.
"""


def adapter_for(spec):
    """The adapter for a loaded spec, or None when the boss is a spec-only stub."""
    if spec.id == "doom-of-mokhaiotl":
        from .doom import DoomAdapter
        return DoomAdapter(spec)
    return None
