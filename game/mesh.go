package game

import "sync"

// Soup is a triangle soup in local space, built once and instanced per frame.
type Soup struct {
	P     []V3
	C     []uint32
	Flags uint8
}

func (s *Soup) Tri(a, b, c V3, col uint32) {
	s.P = append(s.P, a, b, c)
	s.C = append(s.C, col)
	s.C = append(s.C, col)
	s.C = append(s.C, col)
}

func (s *Soup) Quad(a, b, c, d V3, col uint32) {
	s.Tri(a, b, c, col)
	s.Tri(a, c, d, col)
}

func (s *Soup) boxFace(a, b, c, d V3, col uint32) { s.Quad(a, b, c, d, col) }

// Box adds an axis-aligned box centred at c with half extents h.
func (s *Soup) Box(c, h V3, col uint32) {
	x0, x1 := c.X-h.X, c.X+h.X
	y0, y1 := c.Y-h.Y, c.Y+h.Y
	z0, z1 := c.Z-h.Z, c.Z+h.Z
	// +X
	s.boxFace(V(x1, y0, z0), V(x1, y1, z0), V(x1, y1, z1), V(x1, y0, z1), col)
	// -X
	s.boxFace(V(x0, y0, z1), V(x0, y1, z1), V(x0, y1, z0), V(x0, y0, z0), col)
	// +Y
	s.boxFace(V(x0, y1, z0), V(x0, y1, z1), V(x1, y1, z1), V(x1, y1, z0), col)
	// -Y
	s.boxFace(V(x0, y0, z1), V(x0, y0, z0), V(x1, y0, z0), V(x1, y0, z1), col)
	// +Z
	s.boxFace(V(x0, y0, z1), V(x1, y0, z1), V(x1, y1, z1), V(x0, y1, z1), col)
	// -Z
	s.boxFace(V(x1, y0, z0), V(x0, y0, z0), V(x0, y1, z0), V(x1, y1, z0), col)
}

// TaperBox adds a box whose +Y face is scaled by top.
func (s *Soup) TaperBox(c, h V3, top float32, col uint32) {
	x0, x1 := c.X-h.X, c.X+h.X
	z0, z1 := c.Z-h.Z, c.Z+h.Z
	y0, y1 := c.Y-h.Y, c.Y+h.Y
	tx, tz := h.X*top, h.Z*top
	b0 := V(x0, y0, z0)
	b1 := V(x1, y0, z0)
	b2 := V(x1, y0, z1)
	b3 := V(x0, y0, z1)
	t0 := V(c.X-tx, y1, c.Z-tz)
	t1 := V(c.X+tx, y1, c.Z-tz)
	t2 := V(c.X+tx, y1, c.Z+tz)
	t3 := V(c.X-tx, y1, c.Z+tz)
	s.Quad(t0, t1, t2, t3, col)
	s.Quad(b0, b3, b2, b1, col)
	s.Quad(b1, b2, t2, t1, col)
	s.Quad(b3, b0, t0, t3, col)
	s.Quad(b2, b3, t3, t2, col)
	s.Quad(b0, b1, t1, t0, col)
}

func (s *Soup) Reset() {
	s.P = s.P[:0]
	s.C = s.C[:0]
}

// Cone adds a cone with its base centre at b, given radius and height.
func (s *Soup) Cone(b V3, r, h float32, seg int, col uint32) {
	apex := V(b.X, b.Y+h, b.Z)
	for i := 0; i < seg; i++ {
		a0 := float32(i) / float32(seg) * 6.2831853
		a1 := float32(i+1) / float32(seg) * 6.2831853
		p0 := V(b.X+r*float32(cosf(a0)), b.Y, b.Z+r*float32(sinf(a0)))
		p1 := V(b.X+r*float32(cosf(a1)), b.Y, b.Z+r*float32(sinf(a1)))
		s.Tri(p0, p1, apex, col)
		s.Tri(b, p1, p0, col)
	}
}

// Cylinder adds an upright cylinder.
func (s *Soup) Cylinder(b V3, r, h float32, seg int, col uint32) {
	top := V(b.X, b.Y+h, b.Z)
	for i := 0; i < seg; i++ {
		a0 := float32(i) / float32(seg) * 6.2831853
		a1 := float32(i+1) / float32(seg) * 6.2831853
		p0 := V(b.X+r*float32(cosf(a0)), b.Y, b.Z+r*float32(sinf(a0)))
		p1 := V(b.X+r*float32(cosf(a1)), b.Y, b.Z+r*float32(sinf(a1)))
		q0 := V(p0.X, top.Y, p0.Z)
		q1 := V(p1.X, top.Y, p1.Z)
		s.Quad(p0, p1, q1, q0, col)
		s.Tri(b, p1, p0, col)
		s.Tri(top, q0, q1, col)
	}
}

// Sphere adds a low-poly icosphere.
func (s *Soup) Sphere(c V3, r float32, col uint32) {
	t := (1 + float32(sqrtf(5))) / 2
	verts := []V3{
		V(-1, t, 0), V(1, t, 0), V(-1, -t, 0), V(1, -t, 0),
		V(0, -1, t), V(0, 1, t), V(0, -1, -t), V(0, 1, -t),
		V(t, 0, -1), V(t, 0, 1), V(-t, 0, -1), V(-t, 0, 1),
	}
	for i := range verts {
		verts[i] = verts[i].Norm().Mul(r).Add(c)
	}
	faces := [][3]int{
		{0, 11, 5}, {0, 5, 1}, {0, 1, 7}, {0, 7, 10}, {0, 10, 11},
		{1, 5, 9}, {5, 11, 4}, {11, 10, 2}, {10, 7, 6}, {7, 1, 8},
		{3, 9, 4}, {3, 4, 2}, {3, 2, 6}, {3, 6, 8}, {3, 8, 9},
		{4, 9, 5}, {2, 4, 11}, {6, 2, 10}, {8, 6, 7}, {9, 8, 1},
	}
	for _, f := range faces {
		s.Tri(verts[f[0]], verts[f[1]], verts[f[2]], col)
	}
}

// Append transforms src with t and appends it to s.
func (s *Soup) Append(src *Soup, t Aff, tint float32) {
	base := len(s.P)
	s.P = append(s.P, make([]V3, len(src.P))...)
	s.C = append(s.C, make([]uint32, len(src.C))...)
	for i, p := range src.P {
		s.P[base+i] = t.Pt(p)
	}
	for i, c := range src.C {
		if tint != 1 {
			r, g, b := toRGB(c)
			c = fromRGB(r*tint, g*tint, b*tint)
		}
		s.C[base+i] = c
	}
}

func (s *Soup) AppendSoup(src *Soup) {
	s.P = append(s.P, src.P...)
	s.C = append(s.C, src.C...)
}

// --- lofted primitives -----------------------------------------------------

// Loft stitches a sequence of equal-length rings into a closed surface.
func (s *Soup) Loft(rings [][]V3, capEnds bool, col uint32) {
	if len(rings) < 2 || len(rings[0]) < 3 {
		return
	}
	n := len(rings[0])
	for r := 0; r+1 < len(rings); r++ {
		a, b := rings[r], rings[r+1]
		for i := 0; i < n; i++ {
			j := (i + 1) % n
			s.Quad(a[i], a[j], b[j], b[i], col)
		}
	}
	if !capEnds {
		return
	}
	for _, k := range []int{0, len(rings) - 1} {
		ring := rings[k]
		c := V(0, 0, 0)
		for _, p := range ring {
			c = c.Add(p)
		}
		c = c.Mul(1 / float32(len(ring)))
		for i := 0; i < n; i++ {
			j := (i + 1) % n
			s.Tri(c, ring[i], ring[j], col)
		}
	}
}

// RingY builds an elliptical ring in the XZ plane at height y.
func RingY(cx, cy, cz, rx, rz float32, seg int) []V3 {
	out := make([]V3, seg)
	for i := 0; i < seg; i++ {
		a := float32(i) / float32(seg) * 6.2831853
		out[i] = V(cx+rx*cosf(a), cy, cz+rz*sinf(a))
	}
	return out
}

func tubeBasis(dir V3) (V3, V3) {
	up := V(0, 1, 0)
	if absf(dir.Y) > 0.94 {
		up = V(1, 0, 0)
	}
	sa := dir.Cross(up).Norm()
	return sa, sa.Cross(dir).Norm()
}

// Tube builds a tapered round limb between two points, with caps.
func (s *Soup) Tube(a, b V3, r0, r1 float32, seg int, col uint32) {
	d := b.Sub(a)
	L := d.Len()
	if L < 1e-5 {
		return
	}
	f := d.Mul(1 / L)
	sa, sb := tubeBasis(f)
	r0s := make([]V3, seg)
	r1s := make([]V3, seg)
	for i := 0; i < seg; i++ {
		t := float32(i) / float32(seg) * 6.2831853
		u := sa.Mul(cosf(t)).Add(sb.Mul(sinf(t)))
		r0s[i] = a.Add(u.Mul(r0))
		r1s[i] = b.Add(u.Mul(r1))
	}
	s.Loft([][]V3{r0s, r1s}, true, col)
}

// --- icosphere cache -------------------------------------------------------

var (
	icoOnce sync.Once
	icoV    []V3
	icoF    [][3]int
)

func buildIco() {
	t := (1 + float32(sqrtf(5))) / 2
	base := []V3{
		V(-1, t, 0), V(1, t, 0), V(-1, -t, 0), V(1, -t, 0),
		V(0, -1, t), V(0, 1, t), V(0, -1, -t), V(0, 1, -t),
		V(t, 0, -1), V(t, 0, 1), V(-t, 0, -1), V(-t, 0, 1),
	}
	faces := [][3]int{
		{0, 11, 5}, {0, 5, 1}, {0, 1, 7}, {0, 7, 10}, {0, 10, 11},
		{1, 5, 9}, {5, 11, 4}, {11, 10, 2}, {10, 7, 6}, {7, 1, 8},
		{3, 9, 4}, {3, 4, 2}, {3, 2, 6}, {3, 6, 8}, {3, 8, 9},
		{4, 9, 5}, {2, 4, 11}, {6, 2, 10}, {8, 6, 7}, {9, 8, 1},
	}
	verts := base
	for _, f := range faces {
		verts = append(verts, verts[f[0]], verts[f[1]], verts[f[2]])
	}
	// one subdivision, keeping a shared midpoint table
	mid := map[[2]int]int{}
	get := func(a, b int) int {
		k := [2]int{a, b}
		if a > b {
			k = [2]int{b, a}
		}
		if i, ok := mid[k]; ok {
			return i
		}
		m := verts[a].Add(verts[b]).Mul(0.5).Norm()
		verts = append(verts, m)
		mid[k] = len(verts) - 1
		return len(verts) - 1
	}
	var outV []V3
	for i := range base {
		outV = append(outV, base[i].Norm())
	}
	verts = outV
	var outF [][3]int
	for _, f := range faces {
		a, b, c := f[0], f[1], f[2]
		ab, bc, ca := get(a, b), get(b, c), get(c, a)
		outF = append(outF, [3]int{a, ab, ca}, [3]int{b, bc, ab}, [3]int{c, ca, bc}, [3]int{ab, bc, ca})
	}
	for i := range verts {
		verts[i] = verts[i].Norm()
	}
	icoV, icoF = verts, outF
}

// SphereS adds a subdivided ellipsoid.
func (s *Soup) SphereS(c V3, rx, ry, rz float32, col uint32) {
	icoOnce.Do(buildIco)
	for _, f := range icoF {
		a := icoV[f[0]]
		b := icoV[f[1]]
		d := icoV[f[2]]
		scale := func(p V3) V3 { return V(c.X+p.X*rx, c.Y+p.Y*ry, c.Z+p.Z*rz) }
		s.Tri(scale(a), scale(b), scale(d), col)
	}
}

// Disk adds a flat disc facing up, used for pole baskets.
func (s *Soup) DiskY(c V3, r float32, seg int, col uint32) {
	ring := RingY(c.X, c.Y, c.Z, r, r, seg)
	for i := 0; i < seg; i++ {
		j := (i + 1) % seg
		s.Tri(c, ring[i], ring[j], col)
	}
}
