const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const cors = require('cors');
const uuid = require('uuid');
const path = require('path');

const app = express();
const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

// Enable CORS
app.use(cors());
app.use(express.json());

// Gelişmiş veri yapıları
const users = new Map();
const messages = new Map();
const onlineUsers = new Map();
const contacts = new Map();
const friendRequests = new Map();
const chats = new Map();

// Demo kullanıcıları
const demoUsers = [
  { id: 'user1', name: 'Ahmet Yılmaz', username: 'ahmet', password: 'pass123', avatar: 'AY' },
  { id: 'user2', name: 'Ayşe Demir', username: 'ayse', password: 'pass123', avatar: 'AD' },
  { id: 'support', name: 'TıkMesaj Destek', username: 'tikmesajdestek', password: 'support123', avatar: 'TD' }
];

// Demo verilerini yükle
demoUsers.forEach(user => {
  users.set(user.id, user);
  
  // Her kullanıcıya destek ekibini ekle
  if (user.id !== 'support') {
    let userContacts = contacts.get(user.id) || new Map();
    userContacts.set('support', users.get('support'));
    contacts.set(user.id, userContacts);
    
    // Demo sohbet oluştur
    const chatId = `private_${user.id}_support`;
    chats.set(chatId, {
      id: chatId,
      type: 'private',
      members: [user.id, 'support'],
      createdAt: new Date().toISOString()
    });
    
    // Demo mesaj ekle
    const demoMessage = {
      id: uuid.v4(),
      chatId: chatId,
      senderId: 'support',
      text: `Merhaba ${user.name}! TıkMesaj'a hoş geldin. Size nasıl yardımcı olabilirim? 😊`,
      timestamp: new Date().toISOString(),
      type: 'text'
    };
    
    if (!messages.has(chatId)) {
      messages.set(chatId, []);
    }
    messages.get(chatId).push(demoMessage);
  }
});

// WebSocket bağlantı yönetimi
wss.on('connection', (ws) => {
  console.log('Yeni WebSocket bağlantısı');

  ws.on('message', (message) => {
    try {
      const data = JSON.parse(message);
      handleWebSocketMessage(ws, data);
    } catch (error) {
      console.error('WebSocket mesajı işlenirken hata:', error);
    }
  });

  ws.on('close', () => {
    console.log('İstemci bağlantısı kesildi');
    // Çevrimdışı durumunu güncelle
    for (const [userId, userWs] of onlineUsers.entries()) {
      if (userWs === ws) {
        onlineUsers.delete(userId);
        broadcastUserStatus(userId, false);
        break;
      }
    }
  });
});

// WebSocket mesaj işleyici
function handleWebSocketMessage(ws, data) {
  switch (data.type) {
    case 'login':
      handleLogin(ws, data);
      break;
      
    case 'sendMessage':
      handleSendMessage(ws, data);
      break;
      
    case 'typing':
      handleTyping(ws, data);
      break;
      
    case 'friendRequest':
      handleFriendRequest(ws, data);
      break;
      
    case 'acceptFriendRequest':
      handleAcceptFriendRequest(ws, data);
      break;
      
    case 'declineFriendRequest':
      handleDeclineFriendRequest(ws, data);
      break;
      
    case 'getContacts':
      handleGetContacts(ws, data);
      break;
  }
}

// Kullanıcı giriş işlemi
function handleLogin(ws, data) {
  const user = authenticateUser(data.username, data.password);
  if (user) {
    onlineUsers.set(user.id, ws);
    ws.userId = user.id;
    
    // Kullanıcı kontaklarını yükle
    const userContacts = contacts.get(user.id) || new Map();
    
    // Kullanıcının sohbetlerini bul
    const userChats = [];
    chats.forEach(chat => {
      if (chat.members.includes(user.id)) {
        userChats.push(chat);
      }
    });
    
    send(ws, { 
      type: 'loginSuccess', 
      user,
      contacts: Array.from(userContacts.values()),
      friendRequests: Array.from(friendRequests.get(user.id) || []),
      chats: userChats
    });
    
    broadcastUserStatus(user.id, true);
    
    // Bekleyen mesajları gönder
    userChats.forEach(chat => {
      if (messages.has(chat.id)) {
        messages.get(chat.id).forEach(msg => {
          if (msg.receiverId === user.id || msg.chatId === chat.id) {
            send(ws, { type: 'newMessage', message: msg });
          }
        });
      }
    });
  } else {
    send(ws, { type: 'loginError', message: 'Geçersiz kullanıcı adı veya şifre' });
  }
}

// Mesaj gönderme işlemi
function handleSendMessage(ws, data) {
  const { senderId, chatId, text } = data;
  const chat = chats.get(chatId);
  
  if (!chat || !chat.members.includes(senderId)) {
    return send(ws, { type: 'error', message: 'Sohbet bulunamadı veya erişim izniniz yok' });
  }
  
  const messageId = uuid.v4();
  const message = {
    id: messageId,
    chatId: chatId,
    senderId: senderId,
    text: text,
    timestamp: new Date().toISOString(),
    type: 'text'
  };
  
  // Mesajı kaydet
  if (!messages.has(chatId)) {
    messages.set(chatId, []);
  }
  messages.get(chatId).push(message);
  
  // Tüm sohbet üyelerine gönder
  chat.members.forEach(memberId => {
    if (onlineUsers.has(memberId)) {
      send(onlineUsers.get(memberId), { type: 'newMessage', message });
    }
  });
  
  // Göndericiye onay gönder
  send(ws, { type: 'messageSent', message });
}

// Yazıyor durumu işleme
function handleTyping(ws, data) {
  const { chatId, userId, isTyping } = data;
  const chat = chats.get(chatId);
  
  if (chat && chat.members.includes(userId)) {
    // Diğer üyelere bildir
    chat.members.forEach(memberId => {
      if (memberId !== userId && onlineUsers.has(memberId)) {
        send(onlineUsers.get(memberId), { 
          type: 'typing', 
          chatId, 
          userId, 
          isTyping 
        });
      }
    });
  }
}

// Arkadaşlık isteği gönderme
function handleFriendRequest(ws, data) {
  const { fromUserId, toUsername } = data;
  const fromUser = users.get(fromUserId);
  let toUser = null;
  
  // Alıcıyı bul
  for (const user of users.values()) {
    if (user.username === toUsername) {
      toUser = user;
      break;
    }
  }
  
  if (!toUser) {
    return send(ws, { type: 'friendRequestError', message: 'Kullanıcı bulunamadı' });
  }
  
  if (fromUserId === toUser.id) {
    return send(ws, { type: 'friendRequestError', message: 'Kendinize istek gönderemezsiniz' });
  }
  
  // Kontrol: zaten arkadaş mı?
  const userContacts = contacts.get(fromUserId) || new Map();
  if (userContacts.has(toUser.id)) {
    return send(ws, { type: 'friendRequestError', message: 'Bu kullanıcı zaten arkadaşınız' });
  }
  
  // İstek oluştur
  const requestId = uuid.v4();
  const request = {
    id: requestId,
    fromUserId: fromUser.id,
    toUserId: toUser.id,
    fromUser: {
      id: fromUser.id,
      name: fromUser.name,
      username: fromUser.username,
      avatar: fromUser.avatar
    },
    timestamp: new Date().toISOString(),
    status: 'pending'
  };
  
  // İsteği kaydet
  if (!friendRequests.has(toUser.id)) {
    friendRequests.set(toUser.id, new Map());
  }
  friendRequests.get(toUser.id).set(requestId, request);
  
  // Alıcı çevrimiçiyse isteği gönder
  if (onlineUsers.has(toUser.id)) {
    send(onlineUsers.get(toUser.id), { 
      type: 'friendRequest', 
      request 
    });
  }
  
  // Göndericiye onay gönder
  send(ws, { type: 'friendRequestSent', request });
}

// Arkadaşlık isteğini kabul etme
function handleAcceptFriendRequest(ws, data) {
  const { requestId, userId } = data;
  
  // İsteği bul
  const userRequests = friendRequests.get(userId);
  if (!userRequests || !userRequests.has(requestId)) {
    return send(ws, { type: 'friendRequestError', message: 'İstek bulunamadı' });
  }
  
  const request = userRequests.get(requestId);
  const fromUser = users.get(request.fromUserId);
  const toUser = users.get(userId);
  
  // Kontakları ekle
  let senderContacts = contacts.get(request.fromUserId) || new Map();
  senderContacts.set(toUser.id, {
    id: toUser.id,
    name: toUser.name,
    username: toUser.username,
    avatar: toUser.avatar,
    isOnline: onlineUsers.has(toUser.id),
    lastSeen: new Date().toISOString()
  });
  contacts.set(request.fromUserId, senderContacts);
  
  let receiverContacts = contacts.get(userId) || new Map();
  receiverContacts.set(fromUser.id, {
    id: fromUser.id,
    name: fromUser.name,
    username: fromUser.username,
    avatar: fromUser.avatar,
    isOnline: onlineUsers.has(fromUser.id),
    lastSeen: new Date().toISOString()
  });
  contacts.set(userId, receiverContacts);
  
  // Sohbet oluştur
  const chatId = `private_${fromUser.id}_${toUser.id}`;
  const chat = {
    id: chatId,
    type: 'private',
    members: [fromUser.id, toUser.id],
    createdAt: new Date().toISOString()
  };
  chats.set(chatId, chat);
  
  // İsteği sil
  userRequests.delete(requestId);
  
  // Kullanıcılara bildirim gönder
  send(ws, { 
    type: 'friendRequestAccepted', 
    request,
    chatId,
    contact: fromUser
  });
  
  // Diğer kullanıcı çevrimiçiyse ona da bildirim gönder
  if (onlineUsers.has(request.fromUserId)) {
    send(onlineUsers.get(request.fromUserId), {
      type: 'friendRequestAccepted',
      request,
      chatId,
      contact: toUser
    });
  }
}

// Arkadaşlık isteğini reddetme
function handleDeclineFriendRequest(ws, data) {
  const { requestId, userId } = data;
  
  const userRequests = friendRequests.get(userId);
  if (!userRequests || !userRequests.has(requestId)) {
    return send(ws, { type: 'friendRequestError', message: 'İstek bulunamadı' });
  }
  
  const request = userRequests.get(requestId);
  userRequests.delete(requestId);
  
  send(ws, { type: 'friendRequestDeclined', request });
  
  // Diğer kullanıcı çevrimiçiyse ona da bildirim gönder
  if (onlineUsers.has(request.fromUserId)) {
    send(onlineUsers.get(request.fromUserId), {
      type: 'friendRequestDeclined',
      request
    });
  }
}

// Kontakları getirme
function handleGetContacts(ws, data) {
  const { userId } = data;
  const userContacts = contacts.get(userId) || new Map();
  send(ws, { 
    type: 'contactsList', 
    contacts: Array.from(userContacts.values())
  });
}

// Kullanıcı durumunu yayınla
function broadcastUserStatus(userId, isOnline) {
  const statusMessage = {
    type: 'userStatus',
    userId,
    isOnline
  };
  
  // Tüm çevrimiçi kullanıcılara gönder
  onlineUsers.forEach((client, id) => {
    // Sadece bu kullanıcının kontaklarına gönder
    const userContacts = contacts.get(id) || new Map();
    if (userContacts.has(userId)) {
      send(client, statusMessage);
    }
  });
}

// Mesaj gönderme yardımcı fonksiyonu
function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

// Kullanıcı doğrulama
function authenticateUser(username, password) {
  for (const user of users.values()) {
    if (user.username === username && user.password === password) {
      return user;
    }
  }
  return null;
}

// REST API endpoint'leri
app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  const user = authenticateUser(username, password);
  
  if (user) {
    res.json({ 
      success: true, 
      user,
      contacts: Array.from(contacts.get(user.id)?.values() || []),
      friendRequests: Array.from(friendRequests.get(user.id)?.values() || [])
    });
  } else {
    res.status(401).json({ success: false, error: 'Geçersiz kullanıcı adı veya şifre' });
  }
});

app.post('/api/register', (req, res) => {
  const { name, username, password } = req.body;
  
  // Kullanıcı adı kontrolü
  for (const user of users.values()) {
    if (user.username === username) {
      return res.status(400).json({ error: 'Bu kullanıcı adı zaten alınmış' });
    }
  }
  
  const newUser = {
    id: uuid.v4(),
    name,
    username,
    password,
    avatar: name.split(' ').map(n => n[0]).join('').toUpperCase()
  };
  
  users.set(newUser.id, newUser);
  
  // Yeni kullanıcıya destek ekibini ekle
  const userContacts = new Map();
  userContacts.set('support', users.get('support'));
  contacts.set(newUser.id, userContacts);
  
  res.json({ success: true, user: newUser });
});

app.get('/api/messages/:chatId', (req, res) => {
  const { chatId } = req.params;
  const chatMessages = messages.get(chatId) || [];
  res.json(chatMessages);
});

app.get('/api/contacts/:userId', (req, res) => {
  const { userId } = req.params;
  const userContacts = contacts.get(userId) || new Map();
  res.json(Array.from(userContacts.values()));
});

// Üretim ortamı için statik dosyalar
if (process.env.NODE_ENV === 'production') {
  app.use(express.static(path.join(__dirname, 'public')));
  
  app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
  });
}

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`Sunucu ${PORT} portunda çalışıyor`);
});