const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// ─── Game Constants ───────────────────────────────────────────────
const COLORS = ['red', 'blue', 'green', 'yellow'];
const COLOR_NAMES = { red: 'Red', blue: 'Blue', green: 'Green', yellow: 'Yellow' };
const SAFE_SQUARES = [0, 8, 13, 21, 26, 34, 39, 47]; // safe squares on main track
const TRACK_LENGTH = 52;
const HOME_STRETCH_LENGTH = 5;

// Start positions on main track for each color (0-indexed)
const START_POS = { red: 0, blue: 13, green: 26, yellow: 39 };
// Entry to home stretch
const HOME_ENTRY = { red: 51, blue: 12, green: 25, yellow: 38 };

// ─── State ────────────────────────────────────────────────────────
let gameState = null;
let players = {}; // socketId -> { name, color, ready }
let leaderboard = {}; // name -> { name, points, wins, games }

function loadLeaderboard() {
  // In-memory leaderboard (persists while server is running)
  return leaderboard;
}

function createInitialPawns(color) {
  return [0, 1, 2, 3].map(i => ({
    id: i,
    color,
    pos: -1,        // -1 = home base (not yet started)
    trackPos: null, // position on 0-51 main track
    homeStretch: null, // 0-5 in home stretch, 5 = finished
    finished: false
  }));
}

function createGame(playerList) {
  const pawns = {};
  playerList.forEach(p => {
    pawns[p.color] = createInitialPawns(p.color);
  });

  return {
    players: playerList,
    pawns,
    currentTurn: 0, // index into players array
    diceValue: null,
    diceRolled: false,
    sixStreak: 0,
    status: 'playing',
    rankings: [],
    moveablePawns: []
  };
}

// ─── Game Logic ───────────────────────────────────────────────────
function getAbsolutePos(color, trackPos) {
  // Convert local track position (0-51) to absolute for collision detection
  return (START_POS[color] + trackPos) % TRACK_LENGTH;
}

function findMoveablePawns(state, color, dice) {
  const pawns = state.pawns[color];
  const moveable = [];

  pawns.forEach(pawn => {
    if (pawn.finished) return;

    // Pawn in base: can only move out on a 6
    if (pawn.pos === -1) {
      if (dice === 6) moveable.push(pawn.id);
      return;
    }

    // Pawn in home stretch
    if (pawn.homeStretch !== null) {
      const newHS = pawn.homeStretch + dice;
      if (newHS <= 5) moveable.push(pawn.id);
      return;
    }

    // Pawn on main track
    const newTrackPos = pawn.trackPos + dice;
    if (newTrackPos <= TRACK_LENGTH) moveable.push(pawn.id);
  });

  return moveable;
}

function movePawn(state, color, pawnId, dice) {
  const pawn = state.pawns[color][pawnId];
  const events = [];

  // Move from base
  if (pawn.pos === -1) {
    pawn.pos = 0;
    pawn.trackPos = 0;
    pawn.homeStretch = null;
    events.push({ type: 'moved_out', color, pawnId });
  } else if (pawn.homeStretch !== null) {
    // Move in home stretch
    const newHS = pawn.homeStretch + dice;
    pawn.homeStretch = newHS;
    if (newHS === 5) {
      pawn.finished = true;
      events.push({ type: 'finished', color, pawnId });

      // Check if player won
      const allFinished = state.pawns[color].every(p => p.finished);
      if (allFinished) {
        const rank = state.rankings.length + 1;
        state.rankings.push({ color, rank });
        events.push({ type: 'player_ranked', color, rank });

        if (state.rankings.length === state.players.length - 1) {
          // Last player automatically gets last place
          const lastColor = state.players.find(p => !state.rankings.find(r => r.color === p.color))?.color;
          if (lastColor) {
            state.rankings.push({ color: lastColor, rank: state.players.length });
            events.push({ type: 'player_ranked', color: lastColor, rank: state.players.length });
          }
          state.status = 'finished';
          events.push({ type: 'game_over', rankings: state.rankings });
        }
      }
    }
  } else {
    // Move on main track
    const newTrackPos = pawn.trackPos + dice;

    // Check if entering home stretch
    const homeEntryLocal = (HOME_ENTRY[color] - START_POS[color] + TRACK_LENGTH) % TRACK_LENGTH;
    if (newTrackPos > homeEntryLocal && pawn.trackPos <= homeEntryLocal) {
      // Entering home stretch
      const hsPos = newTrackPos - homeEntryLocal - 1;
      pawn.trackPos = homeEntryLocal;
      pawn.homeStretch = hsPos;
      pawn.pos = -2; // in home stretch
      events.push({ type: 'entered_home_stretch', color, pawnId });

      if (hsPos === 5) {
        pawn.finished = true;
        events.push({ type: 'finished', color, pawnId });
      }
    } else if (newTrackPos === TRACK_LENGTH) {
      // Entering home stretch at entry
      pawn.trackPos = homeEntryLocal;
      pawn.homeStretch = 0;
      pawn.pos = -2;
    } else {
      pawn.trackPos = newTrackPos;
      const absPos = getAbsolutePos(color, newTrackPos);
      pawn.pos = absPos;

      // Check for captures
      if (!SAFE_SQUARES.includes(absPos)) {
        state.players.forEach(p => {
          if (p.color === color) return;
          state.pawns[p.color].forEach(otherPawn => {
            if (otherPawn.pos === absPos && otherPawn.homeStretch === null && !otherPawn.finished) {
              // Capture!
              otherPawn.pos = -1;
              otherPawn.trackPos = null;
              otherPawn.homeStretch = null;
              events.push({ type: 'captured', capturer: color, captured: p.color, pawnId: otherPawn.id });
            }
          });
        });
      }
    }
  }

  return events;
}

function getPoints(rank, total) {
  const pts = [100, 50, 25, 5];
  return pts[rank - 1] || 5;
}

function updateLeaderboard(rankings, players) {
  rankings.forEach(r => {
    const player = players.find(p => p.color === r.color);
    if (!player) return;
    const name = player.name;
    if (!leaderboard[name]) {
      leaderboard[name] = { name, points: 0, wins: 0, games: 0 };
    }
    const pts = getPoints(r.rank, players.length);
    leaderboard[name].points += pts;
    leaderboard[name].games += 1;
    if (r.rank === 1) leaderboard[name].wins += 1;
  });
}

// ─── Socket.io ────────────────────────────────────────────────────
io.on('connection', (socket) => {
  console.log('Connected:', socket.id);

  // Send current state on connect
  socket.emit('state_update', {
    players: Object.values(players),
    gameState: gameState ? sanitizeState(gameState) : null,
    leaderboard: Object.values(leaderboard).sort((a, b) => b.points - a.points)
  });

  socket.on('join', ({ name }) => {
    if (Object.keys(players).length >= 4) {
      socket.emit('error', 'Game is full (4 players max)');
      return;
    }
    if (gameState && gameState.status === 'playing') {
      socket.emit('error', 'Game already in progress');
      return;
    }
    // Check duplicate name
    if (Object.values(players).find(p => p.name === name)) {
      socket.emit('error', 'Name already taken');
      return;
    }

    const takenColors = Object.values(players).map(p => p.color);
    const color = COLORS.find(c => !takenColors.includes(c));

    players[socket.id] = { id: socket.id, name, color, ready: false };
    gameState = null; // reset any finished game

    io.emit('state_update', {
      players: Object.values(players),
      gameState: null,
      leaderboard: Object.values(leaderboard).sort((a, b) => b.points - a.points)
    });

    socket.emit('joined', { color, name });
    console.log(`${name} joined as ${color}`);
  });

  socket.on('ready', () => {
    if (!players[socket.id]) return;
    players[socket.id].ready = true;

    const allPlayers = Object.values(players);
    const allReady = allPlayers.length >= 2 && allPlayers.every(p => p.ready);

    if (allReady && !gameState) {
      gameState = createGame(allPlayers);
      io.emit('game_start', {
        gameState: sanitizeState(gameState),
        players: allPlayers
      });
      broadcastTurn();
    } else {
      io.emit('state_update', {
        players: allPlayers,
        gameState: gameState ? sanitizeState(gameState) : null,
        leaderboard: Object.values(leaderboard).sort((a, b) => b.points - a.points)
      });
    }
  });

  socket.on('roll_dice', () => {
    if (!gameState || gameState.status !== 'playing') return;
    const currentPlayer = gameState.players[gameState.currentTurn];
    if (!currentPlayer || currentPlayer.id !== socket.id) return;
    if (gameState.diceRolled) return;

    const dice = Math.floor(Math.random() * 6) + 1;
    gameState.diceValue = dice;
    gameState.diceRolled = true;

    const moveable = findMoveablePawns(gameState, currentPlayer.color, dice);
    gameState.moveablePawns = moveable;

    io.emit('dice_rolled', {
      color: currentPlayer.color,
      dice,
      moveablePawns: moveable
    });

    // No moveable pawns — skip turn
    if (moveable.length === 0) {
      setTimeout(() => advanceTurn(dice === 6), 1500);
    }
  });

  socket.on('move_pawn', ({ pawnId }) => {
    if (!gameState || gameState.status !== 'playing') return;
    const currentPlayer = gameState.players[gameState.currentTurn];
    if (!currentPlayer || currentPlayer.id !== socket.id) return;
    if (!gameState.diceRolled) return;
    if (!gameState.moveablePawns.includes(pawnId)) return;

    const events = movePawn(gameState, currentPlayer.color, pawnId, gameState.diceValue);

    // Check if game over
    if (gameState.status === 'finished') {
      updateLeaderboard(gameState.rankings, gameState.players);
    }

    io.emit('pawn_moved', {
      color: currentPlayer.color,
      pawnId,
      pawns: gameState.pawns,
      events,
      rankings: gameState.rankings
    });

    if (gameState.status === 'finished') {
      io.emit('game_over', {
        rankings: gameState.rankings,
        players: gameState.players,
        leaderboard: Object.values(leaderboard).sort((a, b) => b.points - a.points)
      });
      // Reset for next game
      Object.values(players).forEach(p => { p.ready = false; });
      gameState = null;
    } else {
      const got6 = gameState.diceValue === 6;
      const captured = events.some(e => e.type === 'captured');
      const extraTurn = got6 || captured;
      advanceTurn(!extraTurn);
    }
  });

  socket.on('new_game', () => {
    if (gameState && gameState.status === 'playing') return;
    Object.values(players).forEach(p => { p.ready = false; });
    gameState = null;
    io.emit('state_update', {
      players: Object.values(players),
      gameState: null,
      leaderboard: Object.values(leaderboard).sort((a, b) => b.points - a.points)
    });
  });

  socket.on('disconnect', () => {
    const p = players[socket.id];
    if (p) {
      console.log(`${p.name} disconnected`);
      delete players[socket.id];
      if (gameState) {
        // If game in progress, end it
        gameState = null;
        io.emit('player_left', { name: p.name });
      }
      io.emit('state_update', {
        players: Object.values(players),
        gameState: null,
        leaderboard: Object.values(leaderboard).sort((a, b) => b.points - a.points)
      });
    }
  });
});

function advanceTurn(advance) {
  gameState.diceRolled = false;
  gameState.diceValue = null;
  gameState.moveablePawns = [];

  if (advance) {
    gameState.currentTurn = (gameState.currentTurn + 1) % gameState.players.length;
    // Skip finished players
    let attempts = 0;
    while (gameState.rankings.find(r => r.color === gameState.players[gameState.currentTurn]?.color) && attempts < 4) {
      gameState.currentTurn = (gameState.currentTurn + 1) % gameState.players.length;
      attempts++;
    }
  }

  broadcastTurn();
}

function broadcastTurn() {
  const currentPlayer = gameState.players[gameState.currentTurn];
  io.emit('your_turn', {
    color: currentPlayer.color,
    name: currentPlayer.name,
    socketId: currentPlayer.id
  });
}

function sanitizeState(state) {
  return {
    players: state.players,
    pawns: state.pawns,
    currentTurn: state.currentTurn,
    diceValue: state.diceValue,
    diceRolled: state.diceRolled,
    status: state.status,
    rankings: state.rankings,
    moveablePawns: state.moveablePawns
  };
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`🎲 Ludo Friends server running on http://localhost:${PORT}`);
});
