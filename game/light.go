package game

// Sun shadows and sky occlusion for the terrain.
//
// The terrain is a heightfield resampled every frame into a camera-centred grid
// of vertex heights. Both lighting terms reuse that grid: a coarse uniform copy
// is built once per frame, and every test after that is a handful of array
// reads, so shading three thousand vertices with real cast shadows costs a
// fraction of the rasterisation it feeds.

// The grid only has to cover where a shadow is legible: past a couple of hundred
// metres the haze has taken the contrast anyway. Keeping it small lets the cells
// be fine enough that a conifer casts a band, not a pool.
const (
	sgNX   = 110 // cells across the shadow grid
	sgNZ   = 96  // cells along it
	sgStep = 2.0 // metres between cells
)

// shadowGrid is the coarse camera-centred heightfield.
type shadowGrid struct {
	x0, z0 float32
	h      []float32
}

// sun horizontal direction and the tangent of its elevation, derived once from
// SunDir so the two can never drift apart.
var (
	sunHX, sunHZ, sunTan float32
)

func init() {
	hl := sqrtf(SunDir.X*SunDir.X + SunDir.Z*SunDir.Z)
	if hl < 1e-5 {
		hl = 1
	}
	sunHX = SunDir.X / hl
	sunHZ = SunDir.Z / hl
	sunTan = SunDir.Y / hl
}

// buildShadowGrid resamples the terrain vertex grid into world-aligned cells. The
// vertex grid grows geometrically away from the lens, so a uniform copy is what
// makes the sun march a constant cost per sample instead of a search.
func (g *Game) buildShadowGrid(px float32, xs, zs []float32, hs []float32, tnz int) {
	sg := &g.sg
	n := sgNX * sgNZ
	if cap(sg.h) < n {
		sg.h = make([]float32, n)
	}
	h := sg.h[:n]
	sg.x0 = px - 35
	sg.z0 = -96

	zi := 0
	for j := 0; j < sgNZ; j++ {
		z := sg.z0 + float32(j)*sgStep
		for zi+1 < len(zs)-1 && zs[zi+1] < z {
			zi++
		}
		dz := zs[zi+1] - zs[zi]
		fz := float32(0)
		if dz > 0 {
			fz = clamp((z-zs[zi])/dz, 0, 1)
		}
		xi := 0
		base := j * sgNX
		for i := 0; i < sgNX; i++ {
			x := sg.x0 + float32(i)*sgStep
			want := x - px
			if want <= xs[0] {
				xi, h[base+i] = 0, hs[zi]
				continue
			}
			for xi+1 < len(xs)-1 && xs[xi+1] < want {
				xi++
			}
			dx := xs[xi+1] - xs[xi]
			fx := float32(0)
			if dx > 0 {
				fx = clamp((want-xs[xi])/dx, 0, 1)
			}
			a := hs[xi*tnz+zi]
			b := hs[(xi+1)*tnz+zi]
			c := hs[xi*tnz+zi+1]
			d := hs[(xi+1)*tnz+zi+1]
			top := a + (b-a)*fx
			bot := c + (d-c)*fx
			h[base+i] = top + (bot-top)*fz
		}
	}
	g.stampTreeCrowns(sg)
}

// stampTreeCrowns puts every canopy top standing in the grid into the cell it
// stands in. The sun march below then casts its shadow for free, over the true
// length of a low sun, so the treeline lays real bands across the slope instead
// of one painted ellipse per tree.
func (g *Game) stampTreeCrowns(sg *shadowGrid) {
	w := g.W
	x1 := sg.x0 + float32(sgNX)*sgStep
	z1 := sg.z0 + float32(sgNZ)*sgStep
	lo := int(sg.x0) / propBucket
	hi := int(x1) / propBucket
	if lo < 0 {
		lo = 0
	}
	if hi >= len(w.propc) {
		hi = len(w.propc) - 1
	}
	for b := lo; b <= hi; b++ {
		for _, packed := range w.propc[b] {
			if packed>>24 != 0 {
				continue
			}
			p := w.TreeAt(packed & 0xffffff)
			if p.X < sg.x0 || p.X >= x1 || p.Z < sg.z0 || p.Z >= z1 {
				continue
			}
			ix := int((p.X - sg.x0) / sgStep)
			iz := int((p.Z - sg.z0) / sgStep)
			if ix < 0 || iz < 0 || ix >= sgNX || iz >= sgNZ {
				continue
			}
			if top := p.Y + 5.2*p.Scale; top > sg.h[iz*sgNX+ix] {
				sg.h[iz*sgNX+ix] = top
			}
		}
	}
}

// sgAt samples the coarse grid, reporting whether the point is inside it.
func (g *Game) sgAt(x, z float32) (float32, bool) {
	sg := &g.sg
	fx := (x - sg.x0) / sgStep
	fz := (z - sg.z0) / sgStep
	if fx < 0 || fz < 0 || fx >= sgNX-2 || fz >= sgNZ-2 {
		return 0, false
	}
	ix := int(fx)
	iz := int(fz)
	tx := fx - float32(ix)
	tz := fz - float32(iz)
	r0 := iz*sgNX + ix
	r1 := r0 + sgNX
	h := sg.h
	a := h[r0] + (h[r0+1]-h[r0])*tx
	b := h[r1] + (h[r1+1]-h[r1])*tx
	return a + (b-a)*tz, true
}

// sunSteps are horizontal distances for the shadow march, spaced so the near
// ridge line is tested finely and the far one is still covered in a few samples.
var sunSteps = [8]float32{2.5, 5.5, 10, 17, 27, 43, 68, 105}

// sunVis returns 1 when the point sees the sun and 0 when a ridge blocks it.
// A penumbra comes from the size of the blocking height: the sun is a disc, not
// a point, so a slack edge a metre or so deep reads as soft rather than cut.
func (g *Game) sunVis(x, y, z float32) float32 {
	block := float32(-1e9)
	for _, s := range sunSteps {
		h, ok := g.sgAt(x+sunHX*s, z+sunHZ*s)
		if !ok {
			continue
		}
		if b := h - (y + sunTan*s); b > block {
			block = b
			if b > 3.5 {
				break
			}
		}
	}
	if block <= 0 {
		return 1
	}
	// only a caster that stands well above the ray takes the sun: this keeps a
	// canopy's shadow tight instead of letting the coarse grid smear it wide
	return 1 - sstep(0.35, 1.0, block)
}

// skyVis is the openness of the sky above a point: a hollow under a bank sees
// less of it than a wind-scoured crest, and that difference is most of what
// makes snow read as a lit surface rather than a flat sheet.
func (g *Game) skyVis(x, y, z float32) float32 {
	// a short radius on purpose: this is the hollow a skier is standing in, not a
	// valley-wide wash, which at 26 m read as fog lying on the snow
	const r = 12
	worst := float32(0)
	for d := 0; d < 4; d++ {
		ang := 0.785398 + float32(d)*1.5708
		h, ok := g.sgAt(x+cosf(ang)*r, z+sinf(ang)*r)
		if !ok {
			continue
		}
		if s := (h - y) / r; s > worst {
			worst = s
		}
	}
	return clamp(1-worst*1.3, 0.62, 1)
}
