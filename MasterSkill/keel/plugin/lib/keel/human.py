"""Human confirmation for decisions that grant trust or change another program's configuration.
This is friction, not a security boundary: an agent with a shell and Python can import the library directly. What it prevents is the accidental or injected
one-line `keel approve ...` from a tool shell, which has no controlling terminal. Hook-capable hosts additionally deny these verbs (hooks.APPROVAL_VERBS)."""
import os, sys

class HumanRequired(Exception): pass

def confirm(what: str):
    """Ask on the controlling terminal. `KEEL_APPROVE_YES=1` is for automation the user runs themselves (setup.sh, tests, CI); agents must not set it."""
    if os.environ.get("KEEL_APPROVE_YES") == "1": return
    try: tty = open("/dev/tty", "r+")
    except OSError:
        raise HumanRequired(f"needs a human: {what}. This shell has no terminal to ask on. Run the same command yourself in a terminal (not through the agent), or set KEEL_APPROVE_YES=1 for your own automation.")
    with tty:
        tty.write(f"\nKeel asks for your confirmation: {what}\nType 'yes' to proceed: "); tty.flush()
        if tty.readline().strip().lower() != "yes": raise HumanRequired("not confirmed; nothing changed")
