"""Gera build/icon.png: icone proprio do feroz-ssh (prompt >_ sobre ambar). Sem dependencias."""
import struct
import zlib
from pathlib import Path

SIZE = 512
SS = 3  # amostras por eixo, para suavizar as bordas
BG, FG = (232, 163, 61), (30, 24, 16)
CHEVRON = [((140, 160), (244, 256)), ((244, 256), (140, 352))]
CURSOR = ((272, 352), (388, 352))


def seg_dist(px, py, a, b):
    ax, ay, bx, by = *a, *b
    dx, dy = bx - ax, by - ay
    t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    return ((px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2) ** 0.5


def sample(x, y):
    """Cor do ponto, ou None fora do quadrado arredondado."""
    margin, radius = 16, 112
    cx = min(max(x, margin + radius), SIZE - margin - radius)
    cy = min(max(y, margin + radius), SIZE - margin - radius)
    if (x - cx) ** 2 + (y - cy) ** 2 > radius**2:
        return None
    if any(seg_dist(x, y, a, b) <= 26 for a, b in [*CHEVRON, CURSOR]):
        return FG
    return BG


def pixel(x, y):
    hits = [sample(x + (i + 0.5) / SS, y + (j + 0.5) / SS) for i in range(SS) for j in range(SS)]
    solid = [c for c in hits if c]
    if not solid:
        return bytes(4)
    rgb = [sum(c[k] for c in solid) // len(solid) for k in range(3)]
    return bytes([*rgb, 255 * len(solid) // len(hits)])


def chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))


rows = b''.join(b'\0' + b''.join(pixel(x, y) for x in range(SIZE)) for y in range(SIZE))
png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', SIZE, SIZE, 8, 6, 0, 0, 0))
png += chunk(b'IDAT', zlib.compress(rows, 9)) + chunk(b'IEND', b'')
Path(__file__).resolve().parent.parent.joinpath('build', 'icon.png').write_bytes(png)
