package game

// MenuItem is one row of a front-end menu. Adj is set for rows that hold a
// value the player changes with left/right, Act for rows that do something.
type MenuItem struct {
	Label string
	Hint  string
	Value func() string
	Act   func()
	Adj   func(dir int)
}

type Menu struct {
	Items []MenuItem
	Sel   int
	T     float32
}

// Set replaces the items, keeping the selection in range.
func (m *Menu) Set(items []MenuItem) {
	m.Items = items
	if m.Sel >= len(items) {
		m.Sel = len(items) - 1
	}
	if m.Sel < 0 {
		m.Sel = 0
	}
}

func (m *Menu) Cur() *MenuItem {
	if m.Sel < 0 || m.Sel >= len(m.Items) {
		return nil
	}
	return &m.Items[m.Sel]
}

// menuRowAt hit-tests the rows as they were last painted, so the pointer and
// the keyboard always agree about where each row is.
func (g *Game) menuRowAt(mx, my float32, n int) int {
	if !g.menuSet || g.menuGap <= 0 {
		return -1
	}
	if mx < g.menuX-30 {
		return -1
	}
	if g.menuValX > 0 {
		if mx > g.menuValX+12 {
			return -1
		}
	} else if mx > g.menuX+300 {
		return -1
	}
	for i := 0; i < n; i++ {
		y := g.menuY + float32(i)*g.menuGap
		if my >= y-20 && my <= y+10 {
			return i
		}
	}
	return -1
}

func (m *Menu) Update(g *Game, in Input) {
	n := len(m.Items)
	if n == 0 {
		return
	}
	hit := g.menuRowAt(in.MouseX, in.MouseY, n)
	if hit >= 0 {
		m.Sel = hit
	}
	if in.MenuUp {
		m.Sel = (m.Sel + n - 1) % n
	}
	if in.MenuDown {
		m.Sel = (m.Sel + 1) % n
	}
	if in.Wheel != 0 {
		dir := 1
		if in.Wheel < 0 {
			dir = -1
		}
		if hit >= 0 && m.Items[hit].Adj != nil {
			m.Items[hit].Adj(dir)
		} else {
			m.Sel = (m.Sel + dir + n) % n
		}
	}
	it := &m.Items[m.Sel]
	if it.Adj != nil {
		if in.MenuLeft {
			it.Adj(-1)
		}
		if in.MenuRight {
			it.Adj(1)
		}
	}
	click := in.MouseClick && hit >= 0
	if in.Confirm || in.Start || click {
		if it.Act != nil {
			it.Act()
		} else if click && it.Adj != nil {
			// a value row has no action of its own, so a click steps it
			it.Adj(1)
		}
	}
}

// Back is pressed while a sub panel is open.
func (g *Game) menuBack() {
	switch g.State {
	case StateOptions, StateControls:
		g.closePanel()
	case StatePause:
		g.State = StateRide
	case StateFinish:
		g.enterTitle()
	}
}
