package main

import "example.com/m/util"

func main() {
	t := util.Thing{}
	t.Run()
	l := Local{}
	l.Do()
}

func use(c *util.Thing) { c.Name() }
