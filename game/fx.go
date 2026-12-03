package game

import (
	"math"
	"runtime"
	"sync"
)

// bayer4 is a 4x4 ordered-dither offset in units of one 8-bit level. The sky is
// a very smooth gradient, and without this the 8-bit output bands visibly.
var bayer4 = [16]float32{
	-0.500, 0.000, -0.375, 0.125,
	0.250, -0.250, 0.375, -0.125,
	-0.375, 0.125, -0.500, 0.000,
	0.375, -0.125, 0.250, -0.250,
}

const bloomDiv = 4

// bloom builds a quarter-resolution glare buffer from the brightest parts of the
// frame: the sun disc, its aureole and the sheen on the snow. Snow at altitude is
// blinding, and without this every highlight stops dead at white instead of
// spilling into the air around it.
func (g *Game) bloom(f *Frame) {
	bw, bh := f.W/bloomDiv, f.H/bloomDiv
	if bw < 8 || bh < 8 {
		g.blW = 0
		return
	}
	stride := bw + 2
	n := stride * (bh + 2)
	if cap(g.bl) < n {
		g.bl = make([]uint32, n)
		g.bl2 = make([]uint32, n)
	}
	bl := g.bl[:n]
	bl2 := g.bl2[:n]
	for i := range bl {
		bl[i] = 0
	}

	// bright pass: a 2x2 box out of each 4x4 block, so the source is read once
	// per output sample rather than four times
	const knee, span = 206, 49
	for y := 0; y < bh; y++ {
		r0 := f.Pix[y*bloomDiv*f.W:]
		r1 := f.Pix[(y*bloomDiv+2)*f.W:]
		o := (y+1)*stride + 1
		for x := 0; x < bw; x++ {
			sx := x * bloomDiv
			c0, c1 := r0[sx], r0[sx+2]
			c2, c3 := r1[sx], r1[sx+2]
			r := int(c0>>16&0xff+c1>>16&0xff+c2>>16&0xff+c3>>16&0xff) / 4
			gg := int(c0>>8&0xff+c1>>8&0xff+c2>>8&0xff+c3>>8&0xff) / 4
			b := int(c0&0xff+c1&0xff+c2&0xff+c3&0xff) / 4
			lum := (r*77 + gg*151 + b*28) >> 8
			k := lum - knee
			if k <= 0 {
				continue
			}
			if k > span {
				k = span
			}
			// square the excess: a soft shoulder, so only genuinely bright
			// pixels bloom and the snow keeps its shading
			s := k * k * 255 / (span * span)
			bl[o+x] = uint32(r*s/255)<<16 | uint32(gg*s/255)<<8 | uint32(b*s/255)
		}
	}

	// two separable [1 2 1] passes. The buffer carries a one-cell zero border so
	// the kernel never reads outside it.
	for pass := 0; pass < 2; pass++ {
		blurH(bl2, bl, bw, bh, stride)
		blurV(bl, bl2, bw, bh, stride)
	}
	g.blW = stride
}

func blurH(dst, src []uint32, w, h, stride int) {
	n := runtime.NumCPU()
	if n > 4 {
		n = 4
	}
	rows := (h + n - 1) / n
	var wg sync.WaitGroup
	for b := 0; b < n; b++ {
		y0 := b * rows
		y1 := y0 + rows
		if y1 > h {
			y1 = h
		}
		wg.Add(1)
		go func(y0, y1 int) {
			defer wg.Done()
			for y := y0; y < y1; y++ {
				o := (y+1)*stride + 1
				for x := 0; x < w; x++ {
					dst[o+x] = tap3(src[o+x-1], src[o+x], src[o+x+1])
				}
			}
		}(y0, y1)
	}
	wg.Wait()
}

func blurV(dst, src []uint32, w, h, stride int) {
	for y := 0; y < h; y++ {
		o := (y+1)*stride + 1
		for x := 0; x < w; x++ {
			dst[o+x] = tap3(src[o+x-stride], src[o+x], src[o+x+stride])
		}
	}
}

// tap3 is a [1 2 1] kernel over three packed pixels.
func tap3(a, b, c uint32) uint32 {
	r := (int(a>>16&0xff) + 2*int(b>>16&0xff) + int(c>>16&0xff)) / 4
	g := (int(a>>8&0xff) + 2*int(b>>8&0xff) + int(c>>8&0xff)) / 4
	bl := (int(a&0xff) + 2*int(b&0xff) + int(c&0xff)) / 4
	return uint32(r)<<16 | uint32(g)<<8 | uint32(bl)
}

// post applies the glare, the vignette and the colour grade to the rendered
// scene, in that order: grading first would tint the glare twice.
func (g *Game) post() {
	f := g.Scn
	if g.vig == nil || len(g.vig) != f.W*f.H {
		g.vig = make([]float32, f.W*f.H)
		cx := float32(f.W) * 0.5
		cy := float32(f.H) * 0.5
		for y := 0; y < f.H; y++ {
			for x := 0; x < f.W; x++ {
				dx := (float32(x) - cx) / cx
				dy := (float32(y) - cy) / cy
				d := float32(math.Sqrt(float64(dx*dx + dy*dy)))
				v := 1 - 0.13*float32(math.Pow(float64(maxf(0, d-0.55)/0.95), 2.0))
				g.vig[y*f.W+x] = clamp(v, 0, 1)
			}
		}
	}
	bl := g.bl
	blW := g.blW
	bloomOn := blW > 0 && len(bl) >= blW
	n := runtime.NumCPU()
	if n > 4 {
		n = 4
	}
	rows := (f.H + n - 1) / n
	var wg sync.WaitGroup
	for b := 0; b < n; b++ {
		y0 := b * rows
		y1 := y0 + rows
		if y1 > f.H {
			y1 = f.H
		}
		wg.Add(1)
		go func(y0, y1 int) {
			defer wg.Done()
			for y := y0; y < y1; y++ {
				pix := f.Pix[y*f.W : (y+1)*f.W]
				vrow := g.vig[y*f.W : (y+1)*f.W]
				var brow []uint32
				if bloomOn {
					by := (y / bloomDiv) + 1
					if by*blW < len(bl) {
						brow = bl[by*blW : (by+1)*blW]
					}
				}
				for x := 0; x < f.W; x++ {
					c := pix[x]
					r := float32((c>>16)&0xff) / 255
					gg := float32((c>>8)&0xff) / 255
					b := float32(c&0xff) / 255
					v := vrow[x]
					r *= v
					gg *= v
					b *= v
					if brow != nil {
						gc := brow[(x/bloomDiv)+1]
						r += float32((gc>>16)&0xff) * (0.55 / 255)
						gg += float32((gc>>8)&0xff) * (0.52 / 255)
						b += float32(gc&0xff) * (0.44 / 255)
					}
					// split tone: cool shadows, warm highlights
					l := r*0.3 + gg*0.59 + b*0.11
					r += (0.5 - l) * 0.028
					b -= (0.5 - l) * 0.026
					// gentle S-curve and saturation
					l2 := r*0.3 + gg*0.59 + b*0.11
					r = (l2+(r-l2)*1.10-0.5)*1.045 + 0.5
					gg = (l2+(gg-l2)*1.10-0.5)*1.045 + 0.5
					b = (l2+(b-l2)*1.10-0.5)*1.045 + 0.5
					d := bayer4[(y&3)*4+(x&3)] / 255
					pix[x] = fromRGB(r+d, gg+d, b+d)
				}
			}
		}(y0, y1)
	}
	wg.Wait()
}
