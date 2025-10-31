// server/index.js
const express = require('express');
const http = require('http');
const mongoose = require('mongoose');
const bodyParser = require('body-parser');
const cors = require('cors');
const { Server } = require('socket.io');

const User = require('./models/User');
const Restaurant = require('./models/Restaurant');
const MenuItem = require('./models/MenuItem');
const Order = require('./models/Order');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' }});

app.use(cors());
app.use(bodyParser.json());

// Replace with your MongoDB URI
const MONGO = process.env.MONGO || 'mongodb://localhost:27017/zome_proto';
mongoose.connect(MONGO, { useNewUrlParser: true, useUnifiedTopology: true })
  .then(() => console.log('Mongo connected'))
  .catch(err => console.error(err));

/* -- Simple REST API -- */

// create user
app.post('/api/users', async (req, res) => {
  const u = new User(req.body);
  await u.save();
  res.json(u);
});

// list restaurants (simple search)
app.get('/api/restaurants', async (req, res) => {
  const q = req.query.q || '';
  const cuisine = req.query.cuisine;
  const filter = {};
  if (q) filter.name = { $regex: q, $options: 'i' };
  if (cuisine) filter.cuisine = cuisine;
  const list = await Restaurant.find(filter).populate('menu');
  res.json(list);
});

// get single restaurant with menu
app.get('/api/restaurants/:id', async (req, res) => {
  const r = await Restaurant.findById(req.params.id).populate('menu');
  if (!r) return res.status(404).json({ error: 'not found' });
  res.json(r);
});

// get menu item
app.get('/api/menu/:id', async (req, res) => {
  const m = await MenuItem.findById(req.params.id);
  if (!m) return res.status(404).json({ error: 'not found' });
  res.json(m);
});

// create order
app.post('/api/orders', async (req, res) => {
  // req.body: { userId, restaurantId, items: [{ menuItemId, qty }] }
  const { userId, restaurantId, items } = req.body;
  const user = await User.findById(userId);
  if (!user) return res.status(400).json({ error: 'invalid user' });
  const restaurant = await Restaurant.findById(restaurantId);
  if (!restaurant) return res.status(400).json({ error: 'invalid restaurant' });

  // build order items and total
  let total = 0;
  const orderItems = [];
  for (const it of items) {
    const menu = await MenuItem.findById(it.menuItemId);
    if (!menu) return res.status(400).json({ error: 'invalid menu item' });
    const priceAtOrder = menu.price;
    total += priceAtOrder * (it.qty || 1);
    orderItems.push({ menuItem: menu._id, qty: it.qty || 1, priceAtOrder });
  }

  const order = new Order({
    user: user._id,
    restaurant: restaurant._id,
    items: orderItems,
    total,
    status: 'placed'
  });
  await order.save();

  // Emit event via socket to any listeners (client can listen to 'order_created' or room)
  io.emit('order_created', order);

  res.json(order);
});

// list orders for user
app.get('/api/users/:id/orders', async (req, res) => {
  const orders = await Order.find({ user: req.params.id }).populate('restaurant').populate('items.menuItem');
  res.json(orders);
});

// update order status (restaurant or system)
app.post('/api/orders/:id/status', async (req, res) => {
  const { status } = req.body;
  const order = await Order.findByIdAndUpdate(req.params.id, { status }, { new: true }).populate('items.menuItem');
  if (!order) return res.status(404).json({ error: 'not found' });
  io.emit('order_updated', order); // broadcast
  res.json(order);
});

/* -- Socket.IO basic support for real-time updates -- */

io.on('connection', (socket) => {
  console.log('socket connected', socket.id);

  // optionally join rooms like user-<id> etc
  socket.on('subscribe_user', (userId) => {
    socket.join(`user-${userId}`);
  });

  socket.on('disconnect', () => console.log('socket disconnected', socket.id));
});

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => console.log(`Server listening on ${PORT}`));
