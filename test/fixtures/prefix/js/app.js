const express = require('express');
const apiRouter = require('./routes/api');
const app = express();
const admin = express.Router();
admin.get('/stats', (req, res) => res.send('s'));
app.use('/api', apiRouter);
app.use('/admin', admin);
