# What TomStretch's two draw scripts share: finding rigkit, and the mask that
# hides the far paw behind a window's edge while climbing.
import math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

# rigkit's Python side: installed with pip, or the copy npm put in node_modules
# (package.json pins it), or a checkout beside this repo.
try:
    import rigkit  # noqa: F401
except ImportError:
    for p in (os.path.join(ROOT, 'node_modules', 'rigkit', 'python'), os.path.join(ROOT, '..', 'rigkit', 'python')):
        if os.path.isdir(os.path.join(p, 'rigkit')):
            sys.path.insert(0, p)
            break
from rigkit import Mask  # noqa: E402

# The app puts a climbing character's centre HUG of its width away from the
# edge, on the side it faces (src/content/world/locomotion.js, hugX). The side
# view is drawn facing right, so the edge is a vertical line HUG * box width
# right of the box's centre.
HUG = 0.2
# The biped preset's climb pose (rigkit/presets/biped poses.js): the body
# shifts this far right (rig units) and leans this much (degrees). The mask
# lives in the torso, so the edge is given in torso coordinates, undoing both.
CLIMB_SHIFT = 9
CLIMB_LEAN = -4
PARK = 1000  # where the mask rests when not climbing (the preset's maskPark)


def climb_edge(box, scale, feet, at, torso):
    """Mask covering everything on the character's side of the edge, in stage
    coordinates. box, scale: as given to Character. feet, at: the side view's.
    torso: the side view's sTorso pivot (stage)."""
    w = box[0]
    edge = w / 2 + HUG * w - CLIMB_SHIFT  # rig units
    to_stage = lambda x, y: ((x - at[0]) / scale + feet[0], (y - at[1]) / scale + feet[1])
    t = math.radians(-CLIMB_LEAN)
    px, py = torso

    def local(p):
        dx, dy = p[0] - px, p[1] - py
        return (px + math.cos(t) * dx - math.sin(t) * dy, py + math.sin(t) * dx + math.cos(t) * dy)

    corners = [(edge - 1000, -500), (edge, -500), (edge, 600), (edge - 1000, 600)]
    return Mask('climbEdge', [local(to_stage(*c)) for c in corners], park=(PARK, 0))
