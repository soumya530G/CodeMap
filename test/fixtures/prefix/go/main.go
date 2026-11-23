package main

func users(c int) {}
func stats() {}

func main() {
	r := gin.Default()
	v1 := r.Group("/v1")
	us := v1.Group("/users")
	us.GET("/:id", users)

	cr := chi.NewRouter()
	cr.Route("/admin", func(r chi.Router) {
		r.Get("/stats", stats)
	})
	r.GET("/plain", users)
}
