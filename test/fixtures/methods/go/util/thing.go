package util

type Thing struct{}

func (t *Thing) Run()      {}
func (t Thing) Name() string { return "" }
func NewThing() *Thing     { return &Thing{} }
type Namer interface{ Name() string }
type ID int
type Alias = ID
