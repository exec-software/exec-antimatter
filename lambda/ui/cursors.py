"""
Lambda's cursors.

Not imported by anything: run it and paste the two blocks into `theme.css`, which is where
every colour in lambda/ lives and where these have to live too, because a cursor is an image
and an image cannot read a CSS variable.

It is a script rather than eight hand-written data URIs for one reason: there are two themes,
and eight shapes written twice by hand is a surface that ends up with five of eight. Change a
shape here and both palettes change together or neither does.

    python3 lambda/ui/cursors.py

Scope: desktop, taken early. See LAM-0002.
"""
def svg(w, h, body):
    return ("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' "
            f"width='{w}' height='{h}' viewBox='0 0 {w} {h}'>{body}</svg>")

def stroked(d, halo, ink, width='1.2'):
    """A dark halo under a light line, so one drawing reads on any background it lands on."""
    return (f"<path d='{d}' fill='none' stroke='{halo}' stroke-width='3' stroke-linecap='round' "
            f"stroke-linejoin='round' opacity='0.85'/>"
            f"<path d='{d}' fill='none' stroke='{ink}' stroke-width='{width}' stroke-linecap='round' "
            f"stroke-linejoin='round'/>")

ARROW = 'M2 2 L2 19.2 L6.4 15 L9.6 21.6 L12.5 20.2 L9.5 13.7 L16 13.7 Z'
BEAM = 'M3.5 3 h5 M6 3 v18 M3.5 21 h5'
CROSS = ('M12 4 v16 M4 12 h16 M9.5 6.5 L12 4 L14.5 6.5 M9.5 17.5 L12 20 L14.5 17.5 '
         'M6.5 9.5 L4 12 L6.5 14.5 M17.5 9.5 L20 12 L17.5 14.5')
COL = 'M12 3 v10 M8.5 5 L6 8 L8.5 11 M15.5 5 L18 8 L15.5 11'
ROW = 'M3 12 h10 M5 8.5 L8 6 L11 8.5 M5 15.5 L8 18 L11 15.5'
SE = 'M5.5 5.5 L14.5 14.5 M5.5 10.5 v-5 h5 M14.5 9.5 v5 h-5'

def build(field, ink, accent, accent_ink):
    arrow_default = (f"<path d='{ARROW}' fill='{field}' stroke='{ink}' stroke-width='1.3' "
                     "stroke-linejoin='round' opacity='0.96'/>")
    arrow_live = (f"<path d='{ARROW}' fill='{accent}' stroke='{accent_ink}' stroke-width='1.3' "
                  "stroke-linejoin='round'/>")
    held = (f"<path d='{CROSS}' fill='none' stroke='{field}' stroke-width='3' stroke-linecap='round' "
            f"stroke-linejoin='round' opacity='0.85'/>"
            f"<path d='{CROSS}' fill='none' stroke='{ink}' stroke-width='1.2' stroke-linecap='round' "
            f"stroke-linejoin='round'/><circle cx='12' cy='12' r='2.2' fill='{accent}'/>")
    return {
        'default': (svg(20, 26, arrow_default), 2, 2),
        'pointer': (svg(20, 26, arrow_live), 2, 2),
        'text': (svg(12, 24, stroked(BEAM, field, ink)), 6, 12),
        'move': (svg(24, 24, stroked(CROSS, field, ink)), 12, 12),
        'held': (svg(24, 24, held), 12, 12),
        'col': (svg(24, 16, stroked(COL, field, ink)), 12, 8),
        'row': (svg(16, 24, stroked(ROW, field, ink)), 8, 12),
        'se': (svg(20, 20, stroked(SE, field, ink)), 10, 10),
    }

NAMES = {'default': ('--lam-cursor', 'default'), 'pointer': ('--lam-cursor-live', 'pointer'),
         'text': ('--lam-cursor-text', 'text'), 'move': ('--lam-cursor-move', 'move'),
         'held': ('--lam-cursor-held', 'grabbing'), 'col': ('--lam-cursor-col', 'col-resize'),
         'row': ('--lam-cursor-row', 'row-resize'), 'se': ('--lam-cursor-se', 'se-resize')}

def block(theme):
    out = []
    for key, (uri, hx, hy) in build(*theme).items():
        name, fallback = NAMES[key]
        out.append(f'  {name}: url("{uri}") {hx} {hy}, {fallback};')
    return '\n'.join(out)

dark = ('rgb(42,40,38)', 'rgb(232,229,224)', 'rgb(196,78,58)', 'rgb(255,250,248)')
light = ('rgb(238,235,229)', 'rgb(72,68,64)', 'rgb(158,58,48)', 'rgb(250,246,243)')
print('DARK\n' + block(dark) + '\n\nLIGHT\n' + block(light))
