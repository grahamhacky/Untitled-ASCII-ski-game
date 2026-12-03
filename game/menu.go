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

func (m *Menu) Update(in Input) {
	n := len(m.Items)
	if n == 0 {
		return
	}
	if in.MenuUp {
		m.Sel = (m.Sel + n - 1) % n
	}
	if in.MenuDown {
		m.Sel = (m.Sel + 1) % n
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
	if in.Confirm || in.Start {
		if it.Act != nil {
			it.Act()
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
