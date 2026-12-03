package game

import (
	"math"
	"runtime"
	"sort"
	"sync"
)

const (
	InternalW = 1280
	InternalH = 720
	UIW       = 1280
	UIH       = 720

	flagUnlit = 1 << iota
	flagNoFog
	flagDouble
)

// Tri is a world-space triangle queued for rasterisation. Colour is 0xRRGGBB.
// HasV asks for Gouraud shading from CV/VN, which removes the faceting on the snow.
type Tri struct {
	P     [3]V3
	C     uint32
	CV    [3]uint32
	VN    [3]V3
	HasV  bool
	A     uint8
	Flags uint8
	N     V3
	HasN  bool
}

func (t Tri) norm() V3 {
	if t.HasN {
		return t.N
	}
	n := t.P[1].Sub(t.P[0]).Cross(t.P[2].Sub(t.P[0]))
	l := n.Len()
	if l < 1e-9 {
		return V3{0, 1, 0}
	}
	return n.Mul(1 / l)
}

func (t Tri) centroid() V3 {
	return V3{
		(t.P[0].X + t.P[1].X + t.P[2].X) / 3,
		(t.P[0].Y + t.P[1].Y + t.P[2].Y) / 3,
		(t.P[0].Z + t.P[1].Z + t.P[2].Z) / 3,
	}
}

type Frame struct {
	W, H int
	Pix  []uint32
	Z    []float32
	// Grain is the snow-detail cell frequency. It shrinks with a denser
	// framebuffer so the grain stays a texture instead of turning into noise.
	Grain float32
}

func NewFrame(w, h int) *Frame {
	f := &Frame{W: w, H: h, Pix: make([]uint32, w*h), Z: make([]float32, w*h)}
	f.Grain = 36 * float32(math.Sqrt(640/float64(w)))
	return f
}

func (f *Frame) ClearZ() {
	for i := range f.Z {
		f.Z[i] = 0
	}
}

// --- camera ---

type Camera struct {
	Pos   V3
	Fwd   V3
	Right V3
	Up    V3
	Focal float32
	CX    float32
	CY    float32
	Near  float32
	Pitch float32
}

func NewCamera(pos, target V3, fovDeg, w, h float32) Camera {
	fwd := target.Sub(pos).Norm()
	right := fwd.Cross(V3{0, 1, 0}).Norm()
	if right.Len() < 0.5 {
		right = V3{0, 0, 1}
	}
	up := right.Cross(fwd).Norm()
	f := (h * 0.5) / float32(math.Tan(float64(fovDeg)*math.Pi/360))
	return Camera{
		Pos: pos, Fwd: fwd, Right: right, Up: up,
		Focal: f, CX: w * 0.5, CY: h * 0.5, Near: 0.22,
		Pitch: float32(math.Asin(float64(clamp(fwd.Y, -1, 1)))),
	}
}

// View returns camera-space coordinates: X right, Y up, Z forward.
func (c Camera) View(p V3) V3 {
	d := p.Sub(c.Pos)
	return V3{d.Dot(c.Right), d.Dot(c.Up), d.Dot(c.Fwd)}
}

func (c Camera) ProjectS(v V3) (x, y float32) {
	iz := 1 / v.Z
	return c.CX + v.X*c.Focal*iz, c.CY - v.Y*c.Focal*iz
}

// --- lighting ---

var (
	// A sun about 25 degrees up: low enough for warm light and long shadows, high
	// enough that a bank does not put the whole run in shade, which is what made
	// the slope read as one grey wash.
	SunDir   = V3{0.80, 0.42, -0.42}.Norm()
	SunCol   = [3]float32{1.00, 0.91, 0.76}
	SkyAmb   = [3]float32{0.26, 0.36, 0.50}
	FogColor = uint32(0xcbd9e5)
)

func toRGB(c uint32) (float32, float32, float32) {
	return float32((c>>16)&0xff) / 255, float32((c>>8)&0xff) / 255, float32(c&0xff) / 255
}

func fromRGB(r, g, b float32) uint32 {
	r = clamp(r, 0, 1)
	g = clamp(g, 0, 1)
	b = clamp(b, 0, 1)
	return uint32(r*255+0.5)<<16 | uint32(g*255+0.5)<<8 | uint32(b*255+0.5)
}

func mixCol(a, b uint32, t float32) uint32 {
	if t <= 0 {
		return a
	}
	if t >= 1 {
		return b
	}
	ar, ag, ab := toRGB(a)
	br, bg, bb := toRGB(b)
	return fromRGB(ar+(br-ar)*t, ag+(bg-ag)*t, ab+(bb-ab)*t)
}

func blend(dst, src uint32, a float32) uint32 {
	if a <= 0 {
		return dst
	}
	if a >= 1 {
		return src
	}
	dr, dg, db := toRGB(dst)
	sr, sg, sb := toRGB(src)
	return fromRGB(dr+(sr-dr)*a, dg+(sg-dg)*a, db+(sb-db)*a)
}

// fogFor is aerial perspective: cool blue-grey away from the sun, warm haze toward it.
var fogSunCol = uint32(0xf7e8d3)

func fogFor(dir V3) uint32 {
	l := float32(math.Sqrt(float64(dir.X*dir.X + dir.Z*dir.Z)))
	if l < 1e-5 {
		return FogColor
	}
	s := (dir.X*SunDir.X + dir.Z*SunDir.Z) / l
	if s <= 0 {
		return FogColor
	}
	return mixCol(FogColor, fogSunCol, s*s*0.85)
}

// fogK is aerial perspective: snowy air is not clear, and the point where a
// treeline stops being a black silhouette is what gives a slope its depth. A
// shallow exponent keeps the run itself readable while still lifting the ridge
// line a few hundred metres out.
func fogK(depth float32) float32 {
	if depth < 70 {
		return 0
	}
	return 1 - float32(math.Exp(float64(-(depth-70)/400)))
}

// litRGB shades an albedo with sun + sky ambient, a two-lobe snow sheen and a
// warm bounce from the snowfield. ao is the local sky occlusion (1 = open sky).
// tone rolls highlights off toward white without ever clipping them, so lit
// snow keeps its surface instead of turning into a flat sheet.
func tone(v float32) float32 {
	const knee = 0.66
	if v <= knee {
		return v
	}
	x := (v - knee) / (1 - knee)
	// (2,2) Pade of exp(-x): within a few percent of the real thing over the
	// range a highlight ever reaches, and it runs per vertex instead of a libcall
	e := (1 - x*0.5 + x*x*0.0833333) / (1 + x*0.5 + x*x*0.0833333)
	return knee + (1-knee)*(1-e)
}

func litRGB(c uint32, n, viewDir V3, ao float32) (float32, float32, float32) {
	return litRGBVis(c, n, viewDir, ao, 1)
}

// litRGBVis is litRGB with a direct-sun visibility and a sky openness, so terrain
// shadows and hollows run through the same shading model as everything else
// instead of being painted on afterwards.
func litRGBVis(c uint32, n, viewDir V3, ao, sunVis float32) (float32, float32, float32) {
	d := n.Dot(SunDir)
	if d < 0 {
		d = 0
	}
	d *= sunVis
	// Snow has the highest albedo of any natural surface: a shaded slope is not
	// dark, it is lit by the whole sky plus a great deal of bounce off the snow
	// around it. Without that fill the cast shadows read as dirt on the picture.
	up := 0.5 + 0.5*n.Y
	amb := (0.78 + 0.62*up) * ao
	bounce := (1 - clamp(n.Y, 0, 1)) * 0.085
	ar := SkyAmb[0]*amb + SunCol[0]*d*0.98 + bounce
	ag := SkyAmb[1]*amb + SunCol[1]*d*0.98 + bounce*0.92
	ab := SkyAmb[2]*amb + SunCol[2]*d*0.98 + bounce*0.82
	cr, cg, cb := toRGB(c)
	r, g, b := cr*ar, cg*ag, cb*ab

	// snow backscatter: the surface brightens looking into the sun
	if n.Y > 0.45 {
		bs := viewDir.Dot(SunDir)
		bs = 1 + bs*0.22*n.Y*sunVis
		r *= bs
		g *= bs
		b *= bs * 0.99
	}
	// snow and ice: broad sheen plus a tight glint
	if n.Y > 0.45 && sunVis > 0 {
		h := SunDir.Sub(viewDir).Norm()
		s := h.Dot(n)
		if s > 0 {
			// s^14 and s^112 by repeated squaring: same shape as the old Pow
			// pair, a handful of multiplies instead of two libm calls per vertex
			s2 := s * s
			s4 := s2 * s2
			s8 := s4 * s4
			broad := s8 * s4 * s2
			tight := broad * broad
			tight *= tight
			tight *= tight
			ss := (broad*0.028 + tight*0.26) * sunVis
			r += ss * SunCol[0]
			g += ss * SunCol[1]
			b += ss * SunCol[2]
		}
	}
	// filmic shoulder keeps lit snow from clipping to a flat sheet
	return tone(r) * 1.01, tone(g) * 1.01, tone(b) * 1.01
}

// shade applies lighting + distance fog for a whole triangle.
func shade(c uint32, n V3, centroid V3, viewDir V3, flags uint8, depth float32) uint32 {
	if flags&flagUnlit != 0 {
		if flags&flagNoFog == 0 && depth > 220 {
			return mixCol(c, fogFor(viewDir), 1-float32(math.Exp(float64(-(depth-220)/900))))
		}
		return c
	}
	r, g, b := litRGB(c, n, viewDir, 1)
	out := fromRGB(r, g, b)
	if flags&flagNoFog == 0 {
		k := fogK(depth)
		out = mixCol(fogFor(viewDir), out, 1-k)
	}
	return out
}

// shadeV is the per-vertex version used for Gouraud surfaces.
func shadeV(c uint32, n, p, camPos V3, flags uint8) uint32 {
	dv := p.Sub(camPos)
	depth := dv.Len()
	if depth > 1e-4 {
		dv = dv.Mul(1 / depth)
	}
	if flags&flagUnlit != 0 {
		if flags&flagNoFog == 0 {
			return mixCol(c, fogFor(dv), fogK(depth))
		}
		return c
	}
	r, g, b := litRGB(c, n, dv, 1)
	out := fromRGB(r, g, b)
	if flags&flagNoFog == 0 {
		out = mixCol(fogFor(dv), out, 1-fogK(depth))
	}
	return out
}

// --- rasteriser ---

// svert carries the screen position plus what the snow detail needs per pixel:
// inverse depth, world x/z (also pre-multiplied by inverse depth so the
// perspective divide recovers the true surface position), and the surface
// normal's up component.
type svert struct{ x, y, iz, wx, wz, ny, wu, wv float32 }

type poly struct {
	v    [4]svert
	n    int
	c    uint32
	cv   [4]uint32
	grad bool
	det  float32
	a    uint8
	z    float32
}

type Raster struct {
	Tris   []Tri
	Detail float32
	polys  []poly
	cbuf   [4]cvert
	bands  int
}

func NewRaster() *Raster {
	n := runtime.NumCPU()
	if n < 1 {
		n = 1
	}
	if n > 6 {
		n = 6
	}
	return &Raster{Tris: make([]Tri, 0, 1<<15), polys: make([]poly, 0, 1<<15), bands: n}
}

func (r *Raster) Reset() { r.Tris = r.Tris[:0] }

// cvert is one vertex through the near-plane clip: camera and world position,
// normal and albedo all travel together so a clipped edge is shaded properly.
type cvert struct {
	cam V3
	pos V3
	nrm V3
	c   uint32
}

// clipNear clips a camera-space triangle against z >= near, writing into r.cbuf.
func (r *Raster) clipNear(in [3]cvert, near float32) int {
	n := 0
	for i := 0; i < 3; i++ {
		a := in[i]
		b := in[(i+1)%3]
		ain := a.cam.Z >= near
		bin := b.cam.Z >= near
		if ain {
			r.cbuf[n] = a
			n++
		}
		if ain != bin {
			t := (near - a.cam.Z) / (b.cam.Z - a.cam.Z)
			var p cvert
			p.cam = a.cam.Lerp(b.cam, t)
			p.cam.Z = near
			p.pos = a.pos.Lerp(b.pos, t)
			p.nrm = a.nrm.Lerp(b.nrm, t).Norm()
			p.c = mixCol(a.c, b.c, t)
			if n < 4 {
				r.cbuf[n] = p
				n++
			}
		}
	}
	return n
}

func (r *Raster) Render(f *Frame, cam Camera) {
	r.polys = r.polys[:0]
	f.ClearZ()

	for i := range r.Tris {
		t := &r.Tris[i]
		nrm := t.norm()
		cen := t.centroid()
		vdir := cen.Sub(cam.Pos).Norm()
		if t.Flags&flagDouble == 0 {
			if nrm.Dot(vdir) >= 0 {
				continue
			}
		} else if nrm.Dot(vdir) > 0 {
			nrm = nrm.Mul(-1)
		}
		v0 := cam.View(t.P[0])
		v1 := cam.View(t.P[1])
		v2 := cam.View(t.P[2])
		// cheap reject: entirely behind the near plane
		if v0.Z < cam.Near && v1.Z < cam.Near && v2.Z < cam.Near {
			continue
		}
		var cin [3]cvert
		for k := 0; k < 3; k++ {
			cin[k] = cvert{cam: [3]V3{v0, v1, v2}[k], pos: t.P[k], nrm: t.VN[k], c: t.CV[k]}
		}
		cnt := r.clipNear(cin, cam.Near)
		if cnt < 3 {
			continue
		}
		var p poly
		depth := float32(0)
		for k := 0; k < cnt; k++ {
			cv := r.cbuf[k]
			sx, sy := cam.ProjectS(cv.cam)
			iz := 1 / cv.cam.Z
			p.v[k] = svert{sx, sy, iz, cv.pos.X, cv.pos.Z, cv.nrm.Y, cv.pos.X * iz, cv.pos.Z * iz}
			depth += cv.cam.Z
		}
		depth /= float32(cnt)
		p.n = cnt
		p.z = depth
		p.a = t.A
		if t.HasV && t.A == 255 {
			p.grad = true
			// the snow detail is a screen-space shimmer carried on a coarse
			// world phase: it moves with the slope but never aliases into
			// streaks the way a world-space per-pixel hash did
			p.det = clamp(1-depth/r.Detail, 0, 1)
			for k := 0; k < cnt; k++ {
				cv := r.cbuf[k]
				p.cv[k] = shadeV(cv.c, cv.nrm, cv.pos, cam.Pos, t.Flags)
			}
			p.c = p.cv[0]
		} else {
			p.c = shade(t.C, nrm, cen, vdir, t.Flags, depth)
		}

		// screen-space reject
		minX, maxX := p.v[0].x, p.v[0].x
		minY, maxY := p.v[0].y, p.v[0].y
		for k := 1; k < cnt; k++ {
			if p.v[k].x < minX {
				minX = p.v[k].x
			}
			if p.v[k].x > maxX {
				maxX = p.v[k].x
			}
			if p.v[k].y < minY {
				minY = p.v[k].y
			}
			if p.v[k].y > maxY {
				maxY = p.v[k].y
			}
		}
		if maxX < 0 || minX > float32(f.W) || maxY < 0 || minY > float32(f.H) {
			continue
		}
		r.polys = append(r.polys, p)
	}

	// opaque first, then transparent back-to-front
	cut := 0
	for i := range r.polys {
		if r.polys[i].a == 255 {
			r.polys[cut] = r.polys[i]
			cut++
		}
	}
	trans := r.polys[cut:]
	if len(trans) > 1 {
		sort.Slice(trans, func(i, j int) bool { return trans[i].z > trans[j].z })
	}
	r.draw(f, r.polys[:cut], true)
	r.draw(f, trans, false)
}

func (r *Raster) draw(f *Frame, ps []poly, writeZ bool) {
	if len(ps) == 0 {
		return
	}
	bands := r.bands
	if bands < 1 {
		bands = 1
	}
	bandH := (f.H + bands - 1) / bands
	var wg sync.WaitGroup
	for b := 0; b < bands; b++ {
		y0 := b * bandH
		y1 := y0 + bandH
		if y1 > f.H {
			y1 = f.H
		}
		wg.Add(1)
		go func(ps []poly, y0, y1 int) {
			defer wg.Done()
			for i := range ps {
				p := &ps[i]
				if p.n == 3 {
					f.rasterTri(p.v[0], p.v[1], p.v[2], p.c, p.cv[0], p.cv[1], p.cv[2], p.grad, p.det, p.a, writeZ, y0, y1)
				} else if p.grad {
					f.rasterTri(p.v[0], p.v[1], p.v[2], p.c, p.cv[0], p.cv[1], p.cv[2], true, p.det, p.a, writeZ, y0, y1)
					f.rasterTri(p.v[0], p.v[2], p.v[3], p.c, p.cv[0], p.cv[2], p.cv[3], true, p.det, p.a, writeZ, y0, y1)
				} else {
					f.rasterTri(p.v[0], p.v[1], p.v[2], p.c, p.c, p.c, p.c, false, 0, p.a, writeZ, y0, y1)
					f.rasterTri(p.v[0], p.v[2], p.v[3], p.c, p.c, p.c, p.c, false, 0, p.a, writeZ, y0, y1)
				}
			}
		}(ps, y0, y1)
	}
	wg.Wait()
}

func packRGB(r, g, b float32) uint32 {
	if r < 0 {
		r = 0
	} else if r > 255 {
		r = 255
	}
	if g < 0 {
		g = 0
	} else if g > 255 {
		g = 255
	}
	if b < 0 {
		b = 0
	} else if b > 255 {
		b = 255
	}
	return uint32(r+0.5)<<16 | uint32(g+0.5)<<8 | uint32(b+0.5)
}

func (f *Frame) rasterTri(a, b, c svert, col, c0, c1, c2 uint32, grad bool, det float32, alpha uint8, writeZ bool, bandY0, bandY1 int) {
	// ensure a positive area
	area := (b.x-a.x)*(c.y-a.y) - (b.y-a.y)*(c.x-a.x)
	if area == 0 || area != area {
		return
	}
	if area < 0 {
		b, c = c, b
		area = -area
	}
	minX := int(math.Floor(float64(minf(a.x, minf(b.x, c.x)))))
	maxX := int(math.Ceil(float64(maxf(a.x, maxf(b.x, c.x)))))
	minY := int(math.Floor(float64(minf(a.y, minf(b.y, c.y)))))
	maxY := int(math.Ceil(float64(maxf(a.y, maxf(b.y, c.y)))))
	if minX < 0 {
		minX = 0
	}
	if minY < bandY0 {
		minY = bandY0
	}
	if maxX >= f.W {
		maxX = f.W - 1
	}
	if maxY >= bandY1 {
		maxY = bandY1 - 1
	}
	if minX > maxX || minY > maxY {
		return
	}
	inv := 1 / area

	// edge functions
	e0dx := -(c.y - b.y)
	e0dy := c.x - b.x
	e1dx := -(a.y - c.y)
	e1dy := a.x - c.x
	e2dx := -(b.y - a.y)
	e2dy := b.x - a.x

	px := float32(minX) + 0.5
	py := float32(minY) + 0.5
	e0 := (c.x-b.x)*(py-b.y) - (c.y-b.y)*(px-b.x)
	e1 := (a.x-c.x)*(py-c.y) - (a.y-c.y)*(px-c.x)
	e2 := (b.x-a.x)*(py-a.y) - (b.y-a.y)*(px-a.x)
	z0, z1, z2 := a.iz, b.iz, c.iz

	// Gouraud: interpolate the three vertex colours across the face
	var r0, g0, b0, r1, g1, b1, r2, g2, b2 float32
	var ny0, ny1, ny2 float32
	var u0, u1, u2, v0, v1, v2 float32
	glint := float32(0)
	if grad {
		r0, g0, b0 = toRGB(c0)
		r1, g1, b1 = toRGB(c1)
		r2, g2, b2 = toRGB(c2)
		r0, g0, b0 = r0*255, g0*255, b0*255
		r1, g1, b1 = r1*255, g1*255, b1*255
		r2, g2, b2 = r2*255, g2*255, b2*255
		ny0, ny1, ny2 = a.ny, b.ny, c.ny
		// detail only pays off on faces that are all snow
		if ny0 <= 0.55 || ny1 <= 0.55 || ny2 <= 0.55 {
			det = 0
		}
		if det > 0 {
			u0, u1, u2 = a.wu, b.wu, c.wu
			v0, v1, v2 = a.wv, b.wv, c.wv
		}
	}

	for y := minY; y <= maxY; y++ {
		w0 := e0
		w1 := e1
		w2 := e2
		idx := y*f.W + minX
		// the surface texture is low contrast and low frequency, so one
		// sample serves each pair of pixels; that halves the cost of the
		// world divide without any visible loss
		tex := float32(0)
		for x := minX; x <= maxX; x++ {
			if w0 >= 0 && w1 >= 0 && w2 >= 0 {
				iz := (w0*z0 + w1*z1 + w2*z2) * inv
				if iz > f.Z[idx] {
					if alpha == 255 {
						if grad {
							cr := (w0*r0 + w1*r1 + w2*r2) * inv
							cg := (w0*g0 + w1*g1 + w2*g2) * inv
							cb := (w0*b0 + w1*b1 + w2*b2) * inv
							// wind-packed snow is not a smooth plane: the surface
							// texture is anchored to the world, so it stays put while
							// the camera moves instead of shimmering over the snow.
							if det > 0 {
								if x&1 == 0 {
									rz := 1 / iz
									wx := (w0*u0 + w1*u1 + w2*u2) * inv * rz
									wz := (w0*v0 + w1*v1 + w2*v2) * inv * rz
									ny := (w0*ny0 + w1*ny1 + w2*ny2) * inv
									fp := rz * 0.00177 / maxf(ny, 0.22)
									tex = snowTex(wx, wz, fp, det)
									glint = snowGlint(wx, wz, fp, ny, det)
								}
								cr += tex + glint
								cg += tex + glint*0.96
								cb += tex*0.96 + glint*0.80
							}
							f.Pix[idx] = packRGB(cr, cg, cb)
						} else {
							f.Pix[idx] = col
						}
						if writeZ {
							f.Z[idx] = iz
						}
					} else {
						f.Pix[idx] = blend(f.Pix[idx], col, float32(alpha)/255)
					}
				}
			}
			w0 += e0dx
			w1 += e1dx
			w2 += e2dx
			idx++
		}
		e0 += e0dy
		e1 += e1dy
		e2 += e2dy
	}
}

// --- full-screen helpers on the UI frame ---

func (f *Frame) Rect(x, y, w, h int, c uint32, alpha uint8) {
	x0, y0 := x, y
	x1, y1 := x+w, y+h
	if x0 < 0 {
		x0 = 0
	}
	if y0 < 0 {
		y0 = 0
	}
	if x1 > f.W {
		x1 = f.W
	}
	if y1 > f.H {
		y1 = f.H
	}
	if x0 >= x1 || y0 >= y1 {
		return
	}
	for yy := y0; yy < y1; yy++ {
		i := yy*f.W + x0
		if alpha == 255 {
			for xx := x0; xx < x1; xx++ {
				f.Pix[i] = c
				i++
			}
		} else {
			for xx := x0; xx < x1; xx++ {
				f.Pix[i] = blend(f.Pix[i], c, float32(alpha)/255)
				i++
			}
		}
	}
}

// HLine draws a 1px horizontal rule.
func (f *Frame) HLine(x, y, w int, c uint32, alpha uint8) { f.Rect(x, y, w, 1, c, alpha) }

// Blit presents the scene frame on the UI frame. Equal sizes are a plain copy;
// a larger target is sampled bilinearly so the picture never breaks up into
// hard 2x2 blocks when the scene is rendered below the UI resolution. A larger
// source is a supersampled frame and is resolved with a box filter, which is
// what turns the extra samples into smooth edges instead of aliasing.
func Blit(dst, src *Frame) {
	if dst.W == src.W && dst.H == src.H {
		copy(dst.Pix, src.Pix)
		return
	}
	if dst.W < src.W || dst.H < src.H {
		blitDown(dst, src)
		return
	}
	if dst.W >= src.W && dst.H >= src.H {
		blitBilinear(dst, src)
		return
	}
	for y := 0; y < dst.H; y++ {
		sy := y * src.H / dst.H
		srow := src.Pix[sy*src.W : (sy+1)*src.W]
		drow := dst.Pix[y*dst.W : (y+1)*dst.W]
		for x := 0; x < dst.W; x++ {
			drow[x] = srow[x*src.W/dst.W]
		}
	}
}

func blitBilinear(dst, src *Frame) {
	xs := make([]int, dst.W)
	xf := make([]float32, dst.W)
	sx := float32(src.W) / float32(dst.W)
	for x := 0; x < dst.W; x++ {
		f := (float32(x)+0.5)*sx - 0.5
		i := int(math.Floor(float64(f)))
		xf[x] = f - float32(i)
		if i < 0 {
			i = 0
		}
		if i > src.W-2 {
			i = src.W - 2
		}
		xs[x] = i
	}
	sy := float32(src.H) / float32(dst.H)
	n := runtime.NumCPU()
	if n > 4 {
		n = 4
	}
	rows := (dst.H + n - 1) / n
	var wg sync.WaitGroup
	for b := 0; b < n; b++ {
		y0 := b * rows
		y1 := y0 + rows
		if y1 > dst.H {
			y1 = dst.H
		}
		wg.Add(1)
		go func(y0, y1 int) {
			defer wg.Done()
			for y := y0; y < y1; y++ {
				f := (float32(y)+0.5)*sy - 0.5
				i0 := int(math.Floor(float64(f)))
				fy := f - float32(i0)
				if i0 < 0 {
					i0 = 0
					fy = 0
				}
				if i0 > src.H-2 {
					i0 = src.H - 2
					fy = 1
				}
				r0 := src.Pix[i0*src.W : (i0+1)*src.W]
				r1 := src.Pix[(i0+1)*src.W : (i0+2)*src.W]
				drow := dst.Pix[y*dst.W : (y+1)*dst.W]
				for x := 0; x < dst.W; x++ {
					a := r0[xs[x]]
					b2 := r0[xs[x]+1]
					c := r1[xs[x]]
					d := r1[xs[x]+1]
					t := xf[x]
					cr := lerp3(a, b2, c, d, t, fy, 16)
					cg := lerp3(a, b2, c, d, t, fy, 8)
					cb := lerp3(a, b2, c, d, t, fy, 0)
					drow[x] = cr<<16 | cg<<8 | cb
				}
			}
		}(y0, y1)
	}
	wg.Wait()
}

// blitDown resolves a supersampled frame: each target pixel is the average of
// the source pixels it covers.
func blitDown(dst, src *Frame) {
	n := runtime.NumCPU()
	if n > 4 {
		n = 4
	}
	rows := (dst.H + n - 1) / n
	var wg sync.WaitGroup
	for b := 0; b < n; b++ {
		y0 := b * rows
		y1 := y0 + rows
		if y1 > dst.H {
			y1 = dst.H
		}
		wg.Add(1)
		go func(y0, y1 int) {
			defer wg.Done()
			for y := y0; y < y1; y++ {
				sy0 := y * src.H / dst.H
				sy1 := (y + 1) * src.H / dst.H
				if sy1 <= sy0 {
					sy1 = sy0 + 1
				}
				if sy1 > src.H {
					sy1 = src.H
				}
				drow := dst.Pix[y*dst.W : (y+1)*dst.W]
				for x := 0; x < dst.W; x++ {
					sx0 := x * src.W / dst.W
					sx1 := (x + 1) * src.W / dst.W
					if sx1 <= sx0 {
						sx1 = sx0 + 1
					}
					if sx1 > src.W {
						sx1 = src.W
					}
					ar, ag, ab, cnt := 0, 0, 0, 0
					for sy := sy0; sy < sy1; sy++ {
						row := src.Pix[sy*src.W:]
						for sx := sx0; sx < sx1; sx++ {
							c := row[sx]
							ar += int(c>>16) & 0xff
							ag += int(c>>8) & 0xff
							ab += int(c) & 0xff
							cnt++
						}
					}
					if cnt == 0 {
						cnt = 1
					}
					drow[x] = uint32(ar/cnt)<<16 | uint32(ag/cnt)<<8 | uint32(ab/cnt)
				}
			}
		}(y0, y1)
	}
	wg.Wait()
}

// lerp3 bilinearly samples one channel (shift 16/8/0) of four packed pixels.
func lerp3(a, b, c, d uint32, tx, ty float32, shift uint) uint32 {
	ca := float32((a>>shift)&0xff)*(1-tx) + float32((b>>shift)&0xff)*tx
	cb := float32((c>>shift)&0xff)*(1-tx) + float32((d>>shift)&0xff)*tx
	v := ca*(1-ty) + cb*ty
	if v < 0 {
		v = 0
	}
	if v > 255 {
		v = 255
	}
	return uint32(v + 0.5)
}
