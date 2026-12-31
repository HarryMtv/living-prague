import * as THREE from 'three';

/**
 * Generates a 1024×512 procedural facade texture atlas (4×2 grid of 256×256 architectural bay tiles)
 * baked once on startup with GPU mipmaps + anisotropic filtering (zero runtime aliasing).
 *
 * Channel encoding per texel:
 *   R — subtle wall/ornament luminance modulation (0.76..1.00, 224 = neutral wall)
 *   G — glass mask (0 = wall/frame/mullion, 255 = window pane)
 *   B — light architectural trim/frame/sill/lintel mask (0..255)
 *   A — ambient occlusion inside window reveals & beneath ledges (180..255)
 *
 * Tile layout (col, row):
 *   0 (0,0) — Old Town plaster / wood (double-casement Prague window, white frame)
 *   1 (1,0) — Historic XIX-c. tenement (tall window with moulded lintel & sill)
 *   2 (2,0) — Baroque / brownstone (tall window with triangular pediment & subtle quoins)
 *   3 (3,0) — Neoclassical / stone (arched top window with keystone & frieze)
 *   4 (0,1) — Czech panelák / concrete (wide 3-pane horizontal window + panel joint)
 *   5 (1,1) — Modern glass curtain wall (full-width glazing + slim aluminum mullions & spandrel)
 *   6 (2,1) — Industrial loft (wide multi-pane steel factory window)
 *   7 (3,1) — Civic / palace (grand arched window with decorative balustrade)
 */

const W = 1024,
  H = 512,
  S = 256;

function drawBay(ctx: CanvasRenderingContext2D, idx: number) {
  const ox = (idx % 4) * S;
  const oy = Math.floor(idx / 4) * S;

  // Neutral wall background: R=226 (≈0.89), G=0 (no glass), B=0 (no trim), A=255 (no AO)
  ctx.fillStyle = 'rgba(226, 0, 0, 1)';
  ctx.fillRect(ox, oy, S, S);

  // Subtle floor string-course band at very top/bottom of bay
  ctx.fillStyle = 'rgba(210, 0, 18, 0.94)';
  ctx.fillRect(ox, oy + S - 8, S, 8);

  const px = (x: number) => ox + x * S;
  const py = (y: number) => oy + y * S;

  /** Draws a recessed window opening with optional arch top, frame, mullions, sill & lintel. */
  const drawWindow = (opts: {
    x0: number;
    x1: number;
    y0: number;
    y1: number;
    arched?: boolean;
    vMullions?: number; // vertical bars inside pane
    hBar?: number; // horizontal transom y in [0..1] of window height
    frame?: number; // frame thickness in normalized tile units
    sill?: boolean;
    lintel?: 'flat' | 'pediment' | 'keystone' | 'none';
    balustrade?: boolean;
  }) => {
    const {
      x0,
      x1,
      y0,
      y1,
      arched = false,
      vMullions = 1,
      hBar = 0.32,
      frame = 0.022,
      sill = true,
      lintel = 'flat',
      balustrade = false,
    } = opts;
    const cx = (x0 + x1) * 0.5;
    const rw = (x1 - x0) * 0.5;
    const archR = arched ? rw : 0;
    const rectTop = y0 + archR;

    // 1. Subtle outer reveal shadow & carved surround (trim in B)
    ctx.fillStyle = 'rgba(244, 0, 145, 0.96)';
    if (arched) {
      ctx.beginPath();
      ctx.arc(px(cx), py(rectTop), (rw + frame * 1.45) * S, Math.PI, 0);
      ctx.lineTo(px(x1 + frame * 1.45), py(y1 + frame * 0.6));
      ctx.lineTo(px(x0 - frame * 1.45), py(y1 + frame * 0.6));
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.fillRect(
        px(x0 - frame * 1.35),
        py(y0 - frame * 1.15),
        (x1 - x0 + frame * 2.7) * S,
        (y1 - y0 + frame * 2.1) * S,
      );
    }

    // 2. Decorative lintel / pediment / keystone above window
    if (lintel === 'flat') {
      ctx.fillStyle = 'rgba(252, 0, 215, 0.98)';
      ctx.fillRect(px(x0 - frame * 2.2), py(y0 - frame * 2.6), (x1 - x0 + frame * 4.4) * S, frame * 1.5 * S);
      // Soft shadow beneath lintel
      ctx.fillStyle = 'rgba(175, 0, 0, 0.84)';
      ctx.fillRect(px(x0 - frame * 1.9), py(y0 - frame * 1.1), (x1 - x0 + frame * 3.8) * S, frame * 0.7 * S);
    } else if (lintel === 'pediment') {
      ctx.fillStyle = 'rgba(255, 0, 230, 0.98)';
      ctx.beginPath();
      ctx.moveTo(px(x0 - frame * 2.5), py(y0 - frame * 1.2));
      ctx.lineTo(px(cx), py(y0 - frame * 4.8));
      ctx.lineTo(px(x1 + frame * 2.5), py(y0 - frame * 1.2));
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(172, 0, 0, 0.84)';
      ctx.fillRect(px(x0 - frame * 2.2), py(y0 - frame * 1.2), (x1 - x0 + frame * 4.4) * S, frame * 0.75 * S);
    } else if (lintel === 'keystone') {
      ctx.fillStyle = 'rgba(255, 0, 235, 0.99)';
      ctx.fillRect(px(cx - frame * 1.3), py(y0 - frame * 2.4), frame * 2.6 * S, frame * 2.8 * S);
    }

    // 3. Recessed window glass opening (G = 255, soft AO at top)
    ctx.fillStyle = 'rgba(218, 255, 0, 0.88)';
    if (arched) {
      ctx.beginPath();
      ctx.arc(px(cx), py(rectTop), rw * S, Math.PI, 0);
      ctx.lineTo(px(x1), py(y1));
      ctx.lineTo(px(x0), py(y1));
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.fillRect(px(x0), py(y0), (x1 - x0) * S, (y1 - y0) * S);
    }

    // Top inner reveal shadow inside glass
    ctx.fillStyle = 'rgba(165, 235, 0, 0.72)';
    ctx.fillRect(px(x0), py(y0), (x1 - x0) * S, (y1 - y0) * 0.11 * S);

    // 4. Crisp window mullions (G = 0, B = 245 light frame)
    ctx.fillStyle = 'rgba(248, 0, 240, 0.96)';
    const mw = Math.max(0.011, frame * 0.62);
    for (let i = 1; i <= vMullions; i++) {
      const mx = x0 + ((x1 - x0) * i) / (vMullions + 1);
      ctx.fillRect(px(mx - mw * 0.5), py(y0), mw * S, (y1 - y0) * S);
    }
    if (hBar > 0 && hBar < 1) {
      const my = y0 + (y1 - y0) * hBar;
      ctx.fillRect(px(x0), py(my - mw * 0.5), (x1 - x0) * S, mw * S);
    }

    // 5. Optional bottom balustrade (civic/palace)
    if (balustrade) {
      const by0 = y1 - (y1 - y0) * 0.18;
      ctx.fillStyle = 'rgba(248, 0, 225, 0.97)';
      ctx.fillRect(px(x0 - frame), py(by0), (x1 - x0 + frame * 2) * S, frame * 1.1 * S);
      for (let k = 0; k < 5; k++) {
        const bx = x0 + ((x1 - x0) * (k + 0.5)) / 5;
        ctx.fillRect(px(bx - 0.012), py(by0), 0.024 * S, (y1 - by0) * S);
      }
    }

    // 6. Projecting stone sill + drop shadow beneath
    if (sill) {
      ctx.fillStyle = 'rgba(255, 0, 230, 0.99)';
      ctx.fillRect(px(x0 - frame * 2.0), py(y1), (x1 - x0 + frame * 4.0) * S, frame * 1.45 * S);
      ctx.fillStyle = 'rgba(162, 0, 0, 0.80)';
      ctx.fillRect(px(x0 - frame * 1.8), py(y1 + frame * 1.45), (x1 - x0 + frame * 3.6) * S, frame * 1.15 * S);
    }
  };

  if (idx === 0) {
    // Old Town plaster: classic Prague casement window
    drawWindow({ x0: 0.28, x1: 0.72, y0: 0.22, y1: 0.76, vMullions: 1, hBar: 0.34, lintel: 'flat' });
  } else if (idx === 1) {
    // Historic XIX-c. tenement: tall window with moulded lintel
    drawWindow({ x0: 0.26, x1: 0.74, y0: 0.19, y1: 0.78, vMullions: 1, hBar: 0.3, lintel: 'flat' });
  } else if (idx === 2) {
    // Baroque / brownstone: subtle corner pilasters + triangular pediment
    ctx.fillStyle = 'rgba(238, 0, 55, 0.97)';
    ctx.fillRect(px(0), py(0), 0.06 * S, S);
    ctx.fillRect(px(0.94), py(0), 0.06 * S, S);
    drawWindow({ x0: 0.25, x1: 0.75, y0: 0.22, y1: 0.79, vMullions: 1, hBar: 0.32, lintel: 'pediment' });
  } else if (idx === 3) {
    // Neoclassical / stone: arched window + keystone
    ctx.fillStyle = 'rgba(216, 0, 0, 0.95)';
    ctx.fillRect(px(0), py(0.06), S, 0.025 * S);
    drawWindow({ x0: 0.25, x1: 0.75, y0: 0.18, y1: 0.78, arched: true, vMullions: 1, hBar: 0.36, lintel: 'keystone' });
  } else if (idx === 4) {
    // Czech panelák: wide 3-pane window + faint vertical/horizontal concrete panel seams
    ctx.fillStyle = 'rgba(196, 0, 0, 0.90)';
    ctx.fillRect(px(0), py(0), 0.014 * S, S);
    ctx.fillRect(px(0), py(0), S, 0.016 * S);
    drawWindow({
      x0: 0.14,
      x1: 0.86,
      y0: 0.24,
      y1: 0.72,
      vMullions: 2,
      hBar: 0.26,
      frame: 0.016,
      lintel: 'none',
      sill: true,
    });
  } else if (idx === 5) {
    // Modern glass curtain wall: dark spandrel + full-width glazing + slim aluminum mullions
    ctx.fillStyle = 'rgba(190, 60, 0, 0.95)';
    ctx.fillRect(ox, oy, S, S);
    ctx.fillStyle = 'rgba(232, 255, 0, 0.96)';
    ctx.fillRect(px(0.03), py(0.1), 0.94 * S, 0.78 * S);
    ctx.fillStyle = 'rgba(220, 0, 120, 0.98)';
    ctx.fillRect(px(0), py(0), 0.035 * S, S);
    ctx.fillRect(px(0.965), py(0), 0.035 * S, S);
    ctx.fillRect(px(0), py(0.88), S, 0.12 * S);
    ctx.fillRect(px(0), py(0), S, 0.1 * S);
  } else if (idx === 6) {
    // Industrial loft: wide steel-framed multi-pane window
    drawWindow({
      x0: 0.12,
      x1: 0.88,
      y0: 0.26,
      y1: 0.7,
      vMullions: 3,
      hBar: 0.5,
      frame: 0.015,
      lintel: 'none',
      sill: true,
    });
  } else {
    // Civic / palace: grand arched window with balustrade
    ctx.fillStyle = 'rgba(240, 0, 70, 0.97)';
    ctx.fillRect(px(0), py(0), 0.07 * S, S);
    ctx.fillRect(px(0.93), py(0), 0.07 * S, S);
    drawWindow({
      x0: 0.22,
      x1: 0.78,
      y0: 0.16,
      y1: 0.82,
      arched: true,
      vMullions: 1,
      hBar: 0.36,
      lintel: 'keystone',
      balustrade: true,
    });
  }
}

let cached: THREE.CanvasTexture | null = null;

/** Returns the shared 1024×512 Prague facade atlas texture (created once). */
export function getFacadeAtlas(): THREE.CanvasTexture {
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  for (let i = 0; i < 8; i++) drawBay(ctx, i);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.flipY = false;
  tex.needsUpdate = true;
  cached = tex;
  return tex;
}
