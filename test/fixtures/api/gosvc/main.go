package main

import (
	"fmt"
	"net/http"
)

func health(w http.ResponseWriter, r *http.Request) {}
func getOrder(w http.ResponseWriter, r *http.Request) {}

func main() {
	mux := http.NewServeMux()
	mux.HandleFunc("/health", health)
	mux.HandleFunc("GET /orders/{id}", getOrder)
	r.POST("/orders", func(c *gin.Context) {})
	http.Get("http://localhost:8080/health")
	http.Get(fmt.Sprintf("/orders/%d", 3))
	req, _ := http.NewRequest("POST", "/orders", nil)
	_ = req
}
