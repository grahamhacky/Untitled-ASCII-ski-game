package game

import (
	"image"
	"image/color"
	"image/draw"
	"sync"

	"golang.org/x/image/font"
	"golang.org/x/image/font/gofont/gomono"
	"golang.org/x/image/font/opentype"
	"golang.org/x/image/math/fixed"
)

type glyph struct {
	w, h     int
	xoff     int
	adv      float32
	mask     []uint8
	baseline int
}

type Font struct {
	face  font.Face
	size  float64
	mu    sync.Mutex
	cache map[rune]*glyph
}

var (
	parsedFont *opentype.Font
	parseOnce  sync.Once
)

func NewFont(size float64) *Font {
	parseOnce.Do(func() {
		f, err := opentype.Parse(gomono.TTF)
		if err == nil {
			parsedFont = f
		}
	})
	f := &Font{size: size, cache: make(map[rune]*glyph)}
	if parsedFont == nil {
		return f
	}
	face, err := opentype.NewFace(parsedFont, &opentype.FaceOptions{
		Size: size, DPI: 72, Hinting: font.HintingFull,
	})
	if err == nil {
		f.face = face
	}
	return f
}

func (f *Font) glyph(r rune) *glyph {
	f.mu.Lock()
	if g, ok := f.cache[r]; ok {
		f.mu.Unlock()
		return g
	}
	f.mu.Unlock()
	if f.face == nil {
		g := &glyph{adv: float32(f.size) * 0.6}
		f.mu.Lock()
		f.cache[r] = g
		f.mu.Unlock()
		return g
	}
	b, adv, _ := f.face.GlyphBounds(r)
	w := int((b.Max.X - b.Min.X + 63) >> 6)
	h := int((b.Max.Y - b.Min.Y + 63) >> 6)
	g := &glyph{adv: float32(adv) / 64, w: w, h: h}
	if w > 0 && h > 0 {
		m := image.NewAlpha(image.Rect(0, 0, w, h))
		d := font.Drawer{
			Dst:  m,
			Src:  image.NewUniform(color.Alpha{255}),
			Face: f.face,
			Dot:  fixed.Point26_6{X: -b.Min.X, Y: -b.Min.Y},
		}
		d.DrawString(string(r))
		g.mask = make([]uint8, w*h)
		for y := 0; y < h; y++ {
			copy(g.mask[y*w:], m.Pix[y*m.Stride:y*m.Stride+w])
		}
		g.xoff = int(b.Min.X >> 6)
		g.baseline = int((-b.Min.Y) >> 6)
	}
	f.mu.Lock()
	f.cache[r] = g
	f.mu.Unlock()
	return g
}

// Width returns the advance width of s in pixels.
func (f *Font) Width(s string) float32 {
	var w float32
	for _, r := range s {
		g := f.glyph(r)
		if g != nil {
			w += g.adv
		}
	}
	return w
}

// Draw paints s with its baseline at (x,y).
func (f *Font) Draw(dst *Frame, s string, x, y float32, c uint32, alpha uint8) {
	f.draw(dst, s, x, y, c, alpha, 0)
}

// DrawTracked paints s with extra letter spacing (for small caps labels).
func (f *Font) DrawTracked(dst *Frame, s string, x, y float32, c uint32, alpha uint8, tracking float32) {
	f.draw(dst, s, x, y, c, alpha, tracking)
}

func (f *Font) draw(dst *Frame, s string, x, y float32, c uint32, alpha uint8, tracking float32) {
	pen := x
	a := float32(alpha) / 255
	for _, r := range s {
		g := f.glyph(r)
		if g == nil {
			continue
		}
		if g.mask != nil {
			gx := int(pen) + g.xoff
			gy := int(y) - g.baseline
			for yy := 0; yy < g.h; yy++ {
				dy := gy + yy
				if dy < 0 || dy >= dst.H {
					continue
				}
				row := g.mask[yy*g.w : (yy+1)*g.w]
				di := dy*dst.W + gx
				for xx := 0; xx < g.w; xx++ {
					m := row[xx]
					if m == 0 {
						di++
						continue
					}
					dx := gx + xx
					if dx >= 0 && dx < dst.W {
						cov := float32(m) / 255 * a
						dst.Pix[di] = blend(dst.Pix[di], c, cov)
					}
					di++
				}
			}
		}
		pen += g.adv + tracking
	}
}

func (f *Font) DrawCenter(dst *Frame, s string, cx, y float32, c uint32, alpha uint8) {
	f.Draw(dst, s, cx-f.Width(s)/2, y, c, alpha)
}

func (f *Font) DrawRight(dst *Frame, s string, rx, y float32, c uint32, alpha uint8) {
	f.Draw(dst, s, rx-f.Width(s), y, c, alpha)
}

var _ = draw.Draw
