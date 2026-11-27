package srv

type Server struct{}
type Client struct{}

func (s *Server) Start() {
	s.init()
	s.other()
	s.count = 1
}

func (s *Server) init() {}

func (s *Client) Do() { s.dial() }

func (s *Client) dial() {}
