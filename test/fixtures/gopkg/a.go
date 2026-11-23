package main

// helper is mentioned in a comment, and "helper" in a string: neither counts
var msg = "Config and helper"

type Wrapper struct {
	Name  string
	other int
}

func run() {
	helper(1)
	c := Config{Name: "x"}      // Name here is a struct-literal key, not the func Name
	_ = maxRetries + c.Retries  // c.Retries is a field selector
	w := Wrapper{}
	_ = w.Name
	other := shadow()
	_ = other
	sub.Thing()
}
