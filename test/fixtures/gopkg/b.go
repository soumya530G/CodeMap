package main

import "fmt"

const maxRetries = 3

type Config struct {
	Name    string
	Retries int
}

func helper(n int) { fmt.Println(n) }
func Name() string { return "n" }
func other() int   { return 1 }
func shadow() int  { return 2 }
func (c Config) Retry() {}
func Unused()      {}
