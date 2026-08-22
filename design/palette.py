import math

def oklch_to_hex(L, C, h_deg):
    h = math.radians(h_deg)
    a, b = C*math.cos(h), C*math.sin(h)
    l_ = L + 0.3963377774*a + 0.2158037573*b
    m_ = L - 0.1055613458*a - 0.0638541728*b
    s_ = L - 0.0894841775*a - 1.2914855480*b
    l, m, s = l_**3, m_**3, s_**3
    r = +4.0767416621*l - 3.3077115913*m + 0.2309699292*s
    g = -1.2684380046*l + 2.6097574011*m - 0.3413193965*s
    bb = -0.0041960863*l - 0.7034186147*m + 1.7076147010*s
    def enc(x):
        x = max(0.0, min(1.0, x))
        x = 1.055*(x**(1/2.4)) - 0.055 if x > 0.0031308 else 12.92*x
        return round(max(0.0, min(1.0, x))*255)
    return "#%02X%02X%02X" % (enc(r), enc(g), enc(bb))

groups = {
  "neutrals (paper/ink, hue 145, chroma <=0.006)": [
    ("paper",       0.972, 0.003, 145), ("surface",  1.000, 0.000, 145),
    ("ink",         0.205, 0.006, 145), ("ink-70",   0.430, 0.005, 145),
    ("ink-50",      0.565, 0.004, 145), ("ink-30",   0.720, 0.004, 145),
    ("hairline",    0.895, 0.003, 145), ("hairline-strong", 0.830, 0.003, 145),
  ],
  "channel accents (L .72 / C .13)": [
    ("solar",  0.720, 0.130, 78), ("cooling", 0.720, 0.130, 152),
  ],
  "solar ramp light->dark (hue 78)": [
    ("solar-1", 0.955, 0.030, 84), ("solar-2", 0.900, 0.062, 82),
    ("solar-3", 0.840, 0.095, 80), ("solar-4", 0.780, 0.120, 79),
    ("solar-5", 0.700, 0.135, 74),
  ],
  "cooling ramp light->dark (hue 152)": [
    ("cool-1", 0.955, 0.030, 152), ("cool-2", 0.900, 0.062, 152),
    ("cool-3", 0.840, 0.095, 152), ("cool-4", 0.780, 0.120, 152),
    ("cool-5", 0.700, 0.135, 154),
  ],
  "matrix ground + neon (dark surface)": [
    ("ground",   0.155, 0.006, 152), ("ground-2", 0.205, 0.008, 152),
    ("grid",     0.290, 0.010, 152), ("grid-hot", 0.360, 0.014, 152),
    ("neon-solar-1", 0.520, 0.090, 80), ("neon-solar-2", 0.620, 0.125, 80),
    ("neon-solar-3", 0.720, 0.155, 80), ("neon-solar-4", 0.810, 0.175, 82),
    ("neon-solar-5", 0.890, 0.185, 92),
    ("neon-cool-1", 0.520, 0.090, 152), ("neon-cool-2", 0.620, 0.125, 152),
    ("neon-cool-3", 0.720, 0.155, 152), ("neon-cool-4", 0.810, 0.175, 152),
    ("neon-cool-5", 0.890, 0.185, 150),
  ],
}
for title, rows in groups.items():
    print("\n" + title)
    for name, L, C, h in rows:
        print(f"  --{name:16s} {oklch_to_hex(L,C,h)}   oklch({L} {C} {h})")

if __name__ == "__main__" and False:
    pass
