package game

import "math"

type V3 struct{ X, Y, Z float32 }

func V(x, y, z float32) V3    { return V3{x, y, z} }
func (a V3) Add(b V3) V3      { return V3{a.X + b.X, a.Y + b.Y, a.Z + b.Z} }
func (a V3) Sub(b V3) V3      { return V3{a.X - b.X, a.Y - b.Y, a.Z - b.Z} }
func (a V3) Mul(s float32) V3 { return V3{a.X * s, a.Y * s, a.Z * s} }
func (a V3) Dot(b V3) float32 { return a.X*b.X + a.Y*b.Y + a.Z*b.Z }
func (a V3) Len() float32     { return float32(math.Sqrt(float64(a.Dot(a)))) }
func (a V3) Lerp(b V3, t float32) V3 {
	return V3{a.X + (b.X-a.X)*t, a.Y + (b.Y-a.Y)*t, a.Z + (b.Z-a.Z)*t}
}

func (a V3) Cross(b V3) V3 {
	return V3{
		a.Y*b.Z - a.Z*b.Y,
		a.Z*b.X - a.X*b.Z,
		a.X*b.Y - a.Y*b.X,
	}
}

func (a V3) Norm() V3 {
	l := a.Len()
	if l < 1e-6 {
		return V3{0, 1, 0}
	}
	return a.Mul(1 / l)
}

// Aff is an affine transform: a 3x3 basis (row major) plus a translation.
// It maps p to R*p + T.
type Aff struct {
	R [9]float32
	T V3
}

func AIdent() Aff {
	return Aff{R: [9]float32{1, 0, 0, 0, 1, 0, 0, 0, 1}}
}

func ATrans(x, y, z float32) Aff {
	a := AIdent()
	a.T = V3{x, y, z}
	return a
}

func AScale(s float32) Aff {
	return Aff{R: [9]float32{s, 0, 0, 0, s, 0, 0, 0, s}}
}

func ARotX(a float32) Aff {
	c, s := float32(math.Cos(float64(a))), float32(math.Sin(float64(a)))
	return Aff{R: [9]float32{1, 0, 0, 0, c, -s, 0, s, c}}
}

func ARotY(a float32) Aff {
	c, s := float32(math.Cos(float64(a))), float32(math.Sin(float64(a)))
	return Aff{R: [9]float32{c, 0, s, 0, 1, 0, -s, 0, c}}
}

func ARotZ(a float32) Aff {
	c, s := float32(math.Cos(float64(a))), float32(math.Sin(float64(a)))
	return Aff{R: [9]float32{c, -s, 0, s, c, 0, 0, 0, 1}}
}

// ARotAxis rotates a radians about a unit axis (Rodrigues).
func ARotAxis(ax V3, a float32) Aff {
	ax = ax.Norm()
	c, s := float32(math.Cos(float64(a))), float32(math.Sin(float64(a)))
	t := 1 - c
	x, y, z := ax.X, ax.Y, ax.Z
	return Aff{R: [9]float32{
		t*x*x + c, t*x*y - s*z, t*x*z + s*y,
		t*x*y + s*z, t*y*y + c, t*y*z - s*x,
		t*x*z - s*y, t*y*z + s*x, t*z*z + c,
	}}
}

// Mul composes transforms: (a.Mul(b)).Pt(p) == a.Pt(b.Pt(p)).
func (a Aff) Mul(b Aff) Aff {
	var r Aff
	for i := 0; i < 3; i++ {
		for j := 0; j < 3; j++ {
			r.R[i*3+j] = a.R[i*3+0]*b.R[0*3+j] + a.R[i*3+1]*b.R[1*3+j] + a.R[i*3+2]*b.R[2*3+j]
		}
	}
	r.T = a.Pt(b.T)
	return r
}

func (a Aff) Pt(p V3) V3 {
	return V3{
		a.R[0]*p.X + a.R[1]*p.Y + a.R[2]*p.Z + a.T.X,
		a.R[3]*p.X + a.R[4]*p.Y + a.R[5]*p.Z + a.T.Y,
		a.R[6]*p.X + a.R[7]*p.Y + a.R[8]*p.Z + a.T.Z,
	}
}

func (a Aff) Dir(p V3) V3 {
	return V3{
		a.R[0]*p.X + a.R[1]*p.Y + a.R[2]*p.Z,
		a.R[3]*p.X + a.R[4]*p.Y + a.R[5]*p.Z,
		a.R[6]*p.X + a.R[7]*p.Y + a.R[8]*p.Z,
	}
}

func clamp(v, lo, hi float32) float32 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

func lerpf(a, b, t float32) float32 { return a + (b-a)*t }

func smoothstep(t float32) float32 {
	t = clamp(t, 0, 1)
	return t * t * (3 - 2*t)
}

func sstep(a, b, x float32) float32 {
	if b == a {
		return 0
	}
	return smoothstep((x - a) / (b - a))
}

func signf(v float32) float32 {
	if v < 0 {
		return -1
	}
	return 1
}

func mod360(a float32) float32 {
	for a < 0 {
		a += 360
	}
	for a >= 360 {
		a -= 360
	}
	return a
}

// angleDiff returns the signed shortest difference a-b in degrees.
func angleDiff(a, b float32) float32 {
	d := mod360(a - b)
	if d > 180 {
		d -= 360
	}
	return d
}

// --- cheap deterministic value noise ---

func hash2(ix, iy int32) uint32 {
	h := uint32(ix)*0x8da6b343 ^ uint32(iy)*0xd8163841
	h ^= h >> 15
	h *= 0x2c1b3c6d
	h ^= h >> 12
	return h
}

func hashF(ix, iy int32) float32 {
	return float32(hash2(ix, iy)&0xffff) / 65535
}

// vnoise is smooth value noise in [0,1].
func vnoise(x, y float32) float32 {
	ix := int32(math.Floor(float64(x)))
	iy := int32(math.Floor(float64(y)))
	fx := x - float32(ix)
	fy := y - float32(iy)
	ux := fx * fx * (3 - 2*fx)
	uy := fy * fy * (3 - 2*fy)
	a := hashF(ix, iy)
	b := hashF(ix+1, iy)
	c := hashF(ix, iy+1)
	d := hashF(ix+1, iy+1)
	return lerpf(lerpf(a, b, ux), lerpf(c, d, ux), uy)
}

// fbm2 is 2-octave value noise in [-1,1].
func fbm2(x, y float32) float32 {
	return (vnoise(x, y)*0.65+vnoise(x*2.17+11.3, y*2.17-7.1)*0.35)*2 - 1
}

func minf(a, b float32) float32 {
	if a < b {
		return a
	}
	return b
}

func maxf(a, b float32) float32 {
	if a > b {
		return a
	}
	return b
}

func absf(a float32) float32 {
	if a < 0 {
		return -a
	}
	return a
}
