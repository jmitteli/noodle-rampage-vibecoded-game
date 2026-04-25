(() => {
  // ============================================================
  // CANVAS SETUP
  // ============================================================
  const canvas = document.getElementById('gameCanvas');
  const ctx    = canvas.getContext('2d');

  const CELL = 20;
  const COLS = 25;
  const ROWS = 25;
  const W    = COLS * CELL;
  const H    = ROWS * CELL;

  canvas.width  = W;
  canvas.height = H;

  // ============================================================
  // DOM REFERENCES
  // ============================================================
  const scoreEl       = document.getElementById('score');
  const bestEl        = document.getElementById('best');
  const lengthEl      = document.getElementById('length');
  const overlay       = document.getElementById('overlay');
  const overlayTitle  = document.getElementById('overlayTitle');
  const overlayMsg    = document.getElementById('overlayMsg');
  const finalScoreEl  = document.getElementById('finalScore');
  const playBtn       = document.getElementById('playBtn');
  const speedBar        = document.getElementById('speedBar');
  const comboEl         = document.getElementById('combo');
  const foodTimerFillEl = document.getElementById('foodTimerFill');
  const nameEntry       = document.getElementById('nameEntry');
  const playerNameInput = document.getElementById('playerName');
  const submitNameBtn = document.getElementById('submitName');
  const leaderboardEl = document.getElementById('leaderboardEl');
  const scoreList     = document.getElementById('scoreList');

  // ============================================================
  // GAME STATE
  // ============================================================
  let snake, dir, nextDir, food, score, gameLoop, paused, alive;
  let bonusFoods = []; // extra food items spawned at max speed
  let foodEaten  = 0;  // total food consumed this game (primary + bonus)

  let baseInterval  = 140;
  const minInterval = 55;
  const speedStep   = 4;

  // ============================================================
  // COMBO MULTIPLIER
  //
  // After food spawns the player has FOOD_TIMER_MS to eat it.
  // Eating before the deadline:  comboLevel++ (max COMBO_MAX)
  // Missing the deadline:        comboLevel-- (min 0), timer resets
  //
  // Score per food = round((10 + length) * getMultiplier())
  // getMultiplier() = 1 + comboLevel * 0.5
  //   level 0 → x1.0  (no bonus)
  //   level 8 → x5.0  (maximum bonus)
  // ============================================================
  const FOOD_TIMER_MS = 5000; // milliseconds per food before combo penalty
  const COMBO_MAX     = 8;

  let comboLevel       = 0;
  let foodDeadline     = 0;   // Date.now() timestamp when current food expires
  let timerExpiryFlash = 0;   // animation-frame countdown for red screen flash

  // ============================================================
  // HIGH SCORE SYSTEM
  //
  // Scores are stored in localStorage as a JSON array of
  // { name: string, score: number } objects, sorted descending.
  // The array is validated on every load to guard against
  // tampered or corrupted localStorage data.
  //
  // Security notes:
  //   - JSON.parse is wrapped in try/catch (malformed JSON throws)
  //   - Every entry is validated: name must be string, score must
  //     be a finite non-negative number
  //   - Names are capped at 20 chars (enforced both in the HTML
  //     maxlength attribute AND in JS before storing)
  //   - Names are always rendered via textContent, never innerHTML,
  //     preventing any XSS from stored name data
  //   - Only { name, score } are saved — no extra properties
  //     can survive a round-trip through localStorage
  // ============================================================
  const LS_KEY      = 'noodleHighScores';
  const MAX_SCORES  = 10;
  const MAX_NAME_LEN = 20;

  let highScores = loadHighScores();
  saveHighScores(); // immediately re-save to purge any corrupt entries from previous sessions

  /**
   * Reads and validates high scores from localStorage.
   * Returns an empty array if data is missing, malformed, or invalid.
   * This prevents corrupted/tampered data from causing runtime errors.
   */
  function loadHighScores() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter(e =>
          e !== null &&
          typeof e === 'object' &&
          typeof e.name === 'string' &&
          typeof e.score === 'number' &&
          Number.isFinite(e.score) &&   // rejects NaN and Infinity
          e.score >= 0
        )
        .map(e => ({
          name:  e.name.slice(0, MAX_NAME_LEN), // re-enforce length cap
          score: Math.floor(e.score),            // ensure integer
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, MAX_SCORES);
    } catch {
      // JSON.parse threw (malformed data) — start fresh
      return [];
    }
  }

  /**
   * Persists high scores to localStorage.
   * Only name and score are saved — any runtime-only flags (isNew, etc.)
   * are intentionally stripped by the explicit property mapping.
   */
  function saveHighScores() {
    const clean = highScores.map(({ name, score }) => ({ name, score }));
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(clean));
    } catch {
      // localStorage unavailable (private mode) or quota exceeded — scores
      // remain in memory for this session but won't persist across page loads.
    }
  }

  /** Returns true if the given score qualifies for the top-10 leaderboard. */
  function isTopTen(s) {
    // Number.isFinite rejects NaN, Infinity, and non-numbers — NaN <= 0 is false
    // in JS, so a plain > 0 check is not enough to catch NaN.
    if (!Number.isFinite(s) || s <= 0) return false;
    return highScores.length < MAX_SCORES || s > highScores[highScores.length - 1].score;
  }

  /**
   * Inserts a new entry into the high scores list, keeps it sorted,
   * caps it at MAX_SCORES, and persists to localStorage.
   * Sanitises the name: trims whitespace, enforces length, falls back
   * to "Anonymous" if the result is empty.
   * Marks the new entry with isNew = true for leaderboard highlighting;
   * this flag is never written to localStorage (saveHighScores strips it).
   */
  function addHighScore(name, s) {
    // Clear stale highlighting from previous entries
    highScores.forEach(e => delete e.isNew);

    const safeName = String(name).trim().slice(0, MAX_NAME_LEN) || 'Anonymous';
    const entry    = { name: safeName, score: Math.floor(s), isNew: true };

    highScores.push(entry);
    highScores.sort((a, b) => b.score - a.score);
    highScores = highScores.slice(0, MAX_SCORES);

    saveHighScores();
  }

  /** Derives the all-time best score from the leaderboard. */
  function topScore() {
    return highScores.length > 0 ? highScores[0].score : 0;
  }

  // Initialise the HUD best display
  bestEl.textContent = topScore();

  // ============================================================
  // COMBO HELPERS
  // ============================================================

  /** Score multiplier at the current combo level: 1.0 → 5.0 */
  function getMultiplier() {
    return 1 + comboLevel * 0.5;
  }

  /**
   * Colour for the combo level.
   * Cold grey at 0, climbing through green → yellow → orange → magenta.
   */
  function comboColor(lvl) {
    if (lvl === 0) return 'rgba(255,255,255,0.3)';
    if (lvl <= 2)  return '#00ff78';
    if (lvl <= 4)  return '#ffe600';
    if (lvl <= 6)  return '#ff8800';
    return '#ff00c8';
  }

  /** Updates the combo HUD span with the current multiplier and its colour. */
  function updateComboDisplay() {
    const color = comboColor(comboLevel);
    comboEl.textContent   = `x${getMultiplier().toFixed(1)}`;
    comboEl.style.color   = color;
    comboEl.style.textShadow = `0 0 10px ${color}`;
  }

  /**
   * Redraws the food freshness bar every animation frame.
   * Width goes from 100% (just spawned) to 0% (deadline reached).
   * Colour shifts from green (120°) to red (0°) as time runs out.
   */
  function updateTimerBar() {
    if (!alive) return;
    const fraction = Math.max(0, (foodDeadline - Date.now()) / FOOD_TIMER_MS);
    const hue      = fraction * 120; // green → yellow → red
    foodTimerFillEl.style.width      = `${fraction * 100}%`;
    foodTimerFillEl.style.background = `hsl(${hue}, 100%, 45%)`;
    foodTimerFillEl.style.boxShadow  = `0 0 8px hsla(${hue}, 100%, 55%, 0.6)`;
  }

  // ============================================================
  // LEADERBOARD RENDERING
  //
  // All user-supplied strings (player names) are inserted via
  // textContent — never innerHTML — so no HTML or script tags
  // in a stored name can execute in the browser.
  // ============================================================

  /**
   * Rebuilds the leaderboard DOM from the current highScores array.
   * Shows the element if there are scores, hides it if empty.
   * Entries marked with isNew get the .lb-new highlight class.
   */
  function renderLeaderboard() {
    scoreList.innerHTML = '';

    if (highScores.length === 0) {
      leaderboardEl.classList.add('hidden');
      return;
    }

    leaderboardEl.classList.remove('hidden');

    highScores.forEach((entry, i) => {
      const li = document.createElement('li');
      if (entry.isNew) li.classList.add('lb-new');

      const rank = document.createElement('span');
      rank.className   = 'lb-rank';
      rank.textContent = `${i + 1}.`;

      const nameSpan = document.createElement('span');
      nameSpan.className   = 'lb-name';
      nameSpan.textContent = entry.name; // safe: textContent, not innerHTML

      const scoreSpan = document.createElement('span');
      scoreSpan.className   = 'lb-score';
      scoreSpan.textContent = entry.score;

      li.appendChild(rank);
      li.appendChild(nameSpan);
      li.appendChild(scoreSpan);
      scoreList.appendChild(li);
    });
  }

  // ============================================================
  // VISUAL CONSTANTS
  // ============================================================
  const HEAD_COLOR  = '#00ff78';
  const BODY_COLORS = ['#00e070', '#00c060', '#00a850', '#008f40'];
  const FOOD_EMOJI  = ['🥟', '🍜', '🍡', '🎂', '🍕', '🌮', '🍔', '🍩'];

  // ============================================================
  // PARTICLE SYSTEM
  // ============================================================
  let particles = [];

  /**
   * Creates 12 particles bursting outward from grid cell (x, y).
   * Evenly spread around a full circle with a small random offset.
   */
  function spawnParticles(x, y) {
    const cx = x * CELL + CELL / 2;
    const cy = y * CELL + CELL / 2;
    for (let i = 0; i < 12; i++) {
      const angle = (Math.PI * 2 / 12) * i + Math.random() * 0.5;
      const speed = 1.5 + Math.random() * 2.5;
      particles.push({
        x: cx, y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 1,
        decay: 0.045 + Math.random() * 0.03,
        r: 2 + Math.random() * 3,
        hue: Math.floor(Math.random() * 60) + 100,
      });
    }
  }

  /**
   * Advances every particle by one frame, applies gravity,
   * and removes dead ones.
   */
  function updateParticles() {
    particles = particles.filter(p => {
      p.x  += p.vx;
      p.y  += p.vy;
      p.vy += 0.08; // gravity
      p.life -= p.decay;
      return p.life > 0;
    });
  }

  /** Draws all live particles as glowing circles. */
  function drawParticles() {
    particles.forEach(p => {
      ctx.save();
      ctx.globalAlpha = p.life;
      ctx.fillStyle   = `hsl(${p.hue}, 100%, 65%)`;
      ctx.shadowColor = `hsl(${p.hue}, 100%, 65%)`;
      ctx.shadowBlur  = 6;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }

  // ============================================================
  // FOOD
  // ============================================================
  let foodEmoji   = '🥟';
  let foodGlow    = 0;
  let foodGlowDir = 1;

  /**
   * Picks a random empty grid cell and places food there.
   * Uses a Set of occupied positions so it never spawns on the snake.
   */
  function placeFood() {
    let pos;
    const occupied = new Set([
      ...snake.map(s => `${s.x},${s.y}`),
      ...bonusFoods.map(f => `${f.x},${f.y}`),
    ]);
    do {
      pos = {
        x: Math.floor(Math.random() * COLS),
        y: Math.floor(Math.random() * ROWS),
      };
    } while (occupied.has(`${pos.x},${pos.y}`));
    food         = pos;
    foodEmoji    = FOOD_EMOJI[Math.floor(Math.random() * FOOD_EMOJI.length)];
    foodDeadline = Date.now() + FOOD_TIMER_MS; // start the freshness countdown
  }

  /**
   * Spawns one bonus food item at a random empty cell.
   * Avoids the snake, the primary food, and any existing bonus foods.
   * Called every 10 food eaten once the speed is maxed out.
   * Includes an attempt cap (500 tries) to avoid an infinite loop on a
   * very full board — if no empty cell is found, no food is added.
   */
  function placeBonusFood() {
    const taken = new Set([
      ...snake.map(s => `${s.x},${s.y}`),
      `${food.x},${food.y}`,
      ...bonusFoods.map(f => `${f.x},${f.y}`),
    ]);
    let pos, attempts = 0;
    do {
      pos = { x: Math.floor(Math.random() * COLS), y: Math.floor(Math.random() * ROWS) };
      attempts++;
    } while (taken.has(`${pos.x},${pos.y}`) && attempts < 500);
    if (attempts < 500) {
      bonusFoods.push({
        x: pos.x, y: pos.y,
        emoji: FOOD_EMOJI[Math.floor(Math.random() * FOOD_EMOJI.length)],
      });
    }
  }

  // ============================================================
  // INITIALISATION — resets all mutable state for a new game
  // ============================================================
  function init() {
    snake     = [{ x: Math.floor(COLS / 2), y: Math.floor(ROWS / 2) }];
    dir       = { x: 1, y: 0 };
    nextDir   = { x: 1, y: 0 };
    score            = 0;
    paused           = false;
    alive            = true;
    particles        = [];
    bonusFoods       = [];
    foodEaten        = 0;
    comboLevel       = 0;
    timerExpiryFlash = 0;

    placeFood(); // also sets foodDeadline
    updateComboDisplay();

    scoreEl.textContent  = 0;
    lengthEl.textContent = 1;
    speedBar.style.width = '0%';
  }

  /** Current tick delay in ms — shrinks with each food eaten. */
  function currentInterval() {
    return Math.max(minInterval, baseInterval - (snake.length - 1) * speedStep);
  }

  /** Speed bar fill percentage (0–100). */
  function speedPercent() {
    const range = baseInterval - minInterval;
    return Math.min(100, ((snake.length - 1) * speedStep / range) * 100);
  }

  // ============================================================
  // GAME TICK
  // ============================================================
  function step() {
    if (paused || !alive) return;

    // Check whether the food deadline passed since the last tick.
    // If so, penalise the combo and give the player a fresh countdown
    // for the same food — this way the penalty fires once per interval,
    // not every tick, so rapid ticking can't trigger multiple penalties.
    if (Date.now() > foodDeadline) {
      comboLevel       = Math.max(0, comboLevel - 1);
      foodDeadline     = Infinity;
      timerExpiryFlash = 8;
      updateComboDisplay();
      audio.sfxComboDown();
    }

    dir = { ...nextDir };

    const head = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };

    // Wrap around edges (Nokia-style)
    head.x = (head.x + COLS) % COLS;
    head.y = (head.y + ROWS) % ROWS;

    // Self-collision — only death condition
    if (snake.some(s => s.x === head.x && s.y === head.y)) {
      die();
      return;
    }

    snake.unshift(head);

    let ate = false;

    if (head.x === food.x && head.y === food.y) {
      ate = true;
      // Eating fast: raise combo before scoring so the reward is immediate
      comboLevel = Math.min(COMBO_MAX, comboLevel + 1);
      updateComboDisplay();

      // Score: (base 10 + length bonus) × current multiplier
      score += Math.round((10 + snake.length) * getMultiplier());
      scoreEl.textContent  = score;
      lengthEl.textContent = snake.length;
      speedBar.style.width = speedPercent() + '%';

      spawnParticles(food.x, food.y);
      audio.sfxEat(comboLevel);
      placeFood();

      foodEaten++;
      // At max speed, every 10th food eaten spawns an extra food item
      if (currentInterval() === minInterval && foodEaten % 5 === 0) {
        placeBonusFood();
      }

      // Restart loop at new (faster) speed; tail is not popped so snake grows
      clearInterval(gameLoop);
      gameLoop = setInterval(step, currentInterval());
    }

    // Check whether the head landed on any bonus food item
    for (let i = bonusFoods.length - 1; i >= 0; i--) {
      if (head.x === bonusFoods[i].x && head.y === bonusFoods[i].y) {
        ate = true;
        score += Math.round((10 + snake.length) * getMultiplier());
        scoreEl.textContent  = score;
        lengthEl.textContent = snake.length;
        speedBar.style.width = speedPercent() + '%';
        spawnParticles(bonusFoods[i].x, bonusFoods[i].y);
        audio.sfxEat(comboLevel);
        bonusFoods.splice(i, 1);
        foodEaten++;
        if (currentInterval() === minInterval && foodEaten % 5 === 0) {
          placeBonusFood();
        }
        break; // head can only occupy one cell
      }
    }

    if (!ate) snake.pop(); // no food eaten — maintain length

    draw();
  }

  // ============================================================
  // RENDERING
  // ============================================================
  function draw() {
    // Background
    ctx.fillStyle = '#06060e';
    ctx.fillRect(0, 0, W, H);

    // Faint grid
    ctx.strokeStyle = 'rgba(255,255,255,0.025)';
    ctx.lineWidth   = 0.5;
    for (let c = 0; c <= COLS; c++) {
      ctx.beginPath(); ctx.moveTo(c * CELL, 0); ctx.lineTo(c * CELL, H); ctx.stroke();
    }
    for (let r = 0; r <= ROWS; r++) {
      ctx.beginPath(); ctx.moveTo(0, r * CELL); ctx.lineTo(W, r * CELL); ctx.stroke();
    }

    drawParticles();

    // ---- Combo timer arc ----
    // A shrinking arc orbiting the food shows how much time is left.
    // Colour shifts from green (fresh) → yellow → red (about to expire).
    if (food) {
      const fraction = Math.max(0, (foodDeadline - Date.now()) / FOOD_TIMER_MS);
      if (fraction > 0) {
        const arcHue = fraction * 120; // 120 = green, 0 = red
        ctx.save();
        ctx.strokeStyle = `hsla(${arcHue}, 100%, 55%, ${0.25 + fraction * 0.55})`;
        ctx.lineWidth   = 2.5;
        ctx.lineCap     = 'round';
        ctx.beginPath();
        ctx.arc(
          food.x * CELL + CELL / 2,
          food.y * CELL + CELL / 2,
          CELL * 0.75,
          -Math.PI / 2,                              // start at 12 o'clock
          -Math.PI / 2 + fraction * Math.PI * 2      // shrink clockwise
        );
        ctx.stroke();
        ctx.restore();
      }
    }

    // Pulsing food glow
    foodGlow += 0.07 * foodGlowDir;
    if (foodGlow > 1 || foodGlow < 0) foodGlowDir *= -1;

    ctx.save();
    ctx.shadowColor  = `hsl(${40 + foodGlow * 60}, 100%, 60%)`;
    ctx.shadowBlur   = 8 + foodGlow * 14;
    ctx.font         = `${CELL + 4}px serif`;
    ctx.textAlign    = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(foodEmoji, food.x * CELL + CELL / 2, food.y * CELL + CELL / 2);
    ctx.restore();

    // Bonus foods — cyan dashed ring + emoji so they're visually distinct
    // from the primary food (which has the shrinking timer arc)
    bonusFoods.forEach(bf => {
      ctx.save();
      ctx.strokeStyle = `rgba(0, 229, 255, ${0.35 + foodGlow * 0.45})`;
      ctx.lineWidth   = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(bf.x * CELL + CELL / 2, bf.y * CELL + CELL / 2, CELL * 0.75, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      ctx.save();
      ctx.shadowColor  = '#00e5ff';
      ctx.shadowBlur   = 6 + foodGlow * 10;
      ctx.font         = `${CELL + 4}px serif`;
      ctx.textAlign    = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(bf.emoji, bf.x * CELL + CELL / 2, bf.y * CELL + CELL / 2);
      ctx.restore();
    });

    // Draw snake from tail → head so the head is always on top
    for (let i = snake.length - 1; i >= 0; i--) {
      const seg    = snake[i];
      const t      = i / Math.max(snake.length - 1, 1); // 0 = head, 1 = tail
      const alpha  = 0.35 + (1 - t) * 0.65;
      const isHead = i === 0;

      const x = seg.x * CELL + 1;
      const y = seg.y * CELL + 1;
      const s = CELL - 2;
      const r = isHead ? 6 : 4;

      if (isHead) {
        ctx.save();
        ctx.shadowColor = '#00ff78';
        ctx.shadowBlur  = 14;
        ctx.fillStyle   = HEAD_COLOR;
        roundRect(ctx, x, y, s, s, r);
        ctx.fill();
        ctx.restore();
        drawEyes(seg, dir);
      } else {
        ctx.globalAlpha = alpha;
        const colorIdx  = Math.min(Math.floor(t * BODY_COLORS.length), BODY_COLORS.length - 1);
        ctx.fillStyle   = BODY_COLORS[colorIdx];
        roundRect(ctx, x, y, s, s, r);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
    }
  }

  /**
   * Draws two eyes on the head's leading face based on movement direction.
   * Dark pupils with a tiny white specular highlight.
   */
  function drawEyes(head, d) {
    const cx = head.x * CELL + CELL / 2;
    const cy = head.y * CELL + CELL / 2;
    let e1, e2;

    if      (d.x ===  1) { e1 = {x: cx+4, y: cy-3}; e2 = {x: cx+4, y: cy+3}; }
    else if (d.x === -1) { e1 = {x: cx-4, y: cy-3}; e2 = {x: cx-4, y: cy+3}; }
    else if (d.y === -1) { e1 = {x: cx-3, y: cy-4}; e2 = {x: cx+3, y: cy-4}; }
    else                 { e1 = {x: cx-3, y: cy+4}; e2 = {x: cx+3, y: cy+4}; }

    ctx.fillStyle = '#0a0a0f';
    [e1, e2].forEach(e => {
      ctx.beginPath(); ctx.arc(e.x, e.y, 2.5, 0, Math.PI * 2); ctx.fill();
    });
    ctx.fillStyle = '#fff';
    [e1, e2].forEach(e => {
      ctx.beginPath(); ctx.arc(e.x - 0.5, e.y - 0.5, 1, 0, Math.PI * 2); ctx.fill();
    });
  }

  /**
   * Draws a rounded rectangle path. We trace it manually because the
   * canvas roundRect spec has limited browser support.
   */
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.arcTo(x + w, y,     x + w, y + r,     r);
    ctx.lineTo(x + w, y + h - r);
    ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
    ctx.lineTo(x + r, y + h);
    ctx.arcTo(x,     y + h, x,     y + h - r, r);
    ctx.lineTo(x,     y + r);
    ctx.arcTo(x,     y,     x + r, y,         r);
    ctx.closePath();
  }

  // Animation loop runs at ~60 fps independently of the game tick speed.
  // Responsible for smooth particle animation, the timer arc, and the timer bar.
  function animLoop() {
    updateParticles();
    updateTimerBar();

    // Draw every frame while alive so the timer arc animates smoothly.
    // Also draw while particles are still active after death.
    if (alive || particles.length > 0) {
      draw();

      // Red flash when the combo timer expires — fades over timerExpiryFlash frames
      if (timerExpiryFlash > 0) {
        ctx.save();
        ctx.fillStyle = `rgba(255, 40, 80, ${(timerExpiryFlash / 8) * 0.35})`;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
        timerExpiryFlash--;
      }
    }

    requestAnimationFrame(animLoop);
  }
  animLoop();

  // ============================================================
  // AUDIO SYSTEM
  //
  // All sounds are synthesised with the Web Audio API — no
  // external files required.
  //
  // Background music uses the "scheduler + lookahead" pattern:
  // a JS timer fires every 50 ms and pre-schedules Web Audio
  // events up to 300 ms ahead.  This keeps timing rock-solid
  // even when the JS thread is busy with game logic.
  //
  // A single masterGain node sits between all sound sources and
  // the audio destination, so muting/unmuting is instantaneous
  // and affects every source uniformly.
  // ============================================================
  const audio = (() => {
    let ctx          = null;   // AudioContext — created on first user gesture
    let masterGain   = null;
    let muted        = false;
    let schedulerTmr = null;
    let playing      = false;
    let seqStep      = 0;
    let nextTime     = 0;

    const BPM   = 140;
    const STEP  = 60 / BPM / 4; // 16th-note duration in seconds (≈ 0.107 s)
    const STEPS = 32;            // 2 bars of 4/4

    // MIDI note number → frequency in Hz
    const hz = n => 440 * Math.pow(2, (n - 69) / 12);

    // ---- Patterns: A minor pentatonic (A C D E G) ----
    // 0 = rest, otherwise MIDI note number
    const MELODY = [
      76,  0, 79,  0, 81,  0, 79, 76, 74,  0, 76,  0, 79,  0,  0,  0,
      81,  0, 79, 76, 74,  0, 76,  0, 79,  0,  0, 81, 79, 76, 74,  0,
    ];
    const BASS = [
      45, 0, 0, 0, 0, 0, 0, 0, 52, 0, 0, 0, 0, 0, 0, 0,
      48, 0, 0, 0, 0, 0, 0, 0, 52, 0, 0, 0, 55, 0, 0, 0,
    ];
    const KICK  = [1,0,0,0,0,0,0,0, 1,0,0,0,0,0,0,0, 1,0,0,0,0,0,0,0, 1,0,0,0,0,0,0,0];
    const HIHAT = [0,0,0,0,1,0,0,0, 0,0,0,0,1,0,0,0, 0,0,0,0,1,0,0,0, 0,0,0,0,1,0,0,0];

    // Creates the AudioContext and master gain node on first call.
    // Must be called inside a user-gesture handler to comply with
    // browser autoplay policies.
    function ensure() {
      if (!ctx) {
        ctx = new (window.AudioContext || window.webkitAudioContext)();
        masterGain = ctx.createGain();
        masterGain.gain.value = muted ? 0 : 0.45;
        masterGain.connect(ctx.destination);
      }
      if (ctx.state === 'suspended') ctx.resume();
    }

    // Oscillator tone with exponential decay envelope
    function tone(freq, t, dur, type, vol) {
      const osc  = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(vol, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain);
      gain.connect(masterGain);
      osc.start(t);
      osc.stop(t + dur + 0.01);
    }

    // Kick drum: sine with a fast pitch drop from 140 Hz → 28 Hz
    function kick(t) {
      const osc  = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(140, t);
      osc.frequency.exponentialRampToValueAtTime(28, t + 0.12);
      gain.gain.setValueAtTime(0.9, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      osc.connect(gain);
      gain.connect(masterGain);
      osc.start(t);
      osc.stop(t + 0.22);
    }

    // Hi-hat: short burst of highpass-filtered white noise
    function hihat(t) {
      const len  = Math.floor(ctx.sampleRate * 0.04);
      const buf  = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      const src  = ctx.createBufferSource();
      src.buffer = buf;
      const flt  = ctx.createBiquadFilter();
      flt.type = 'highpass';
      flt.frequency.value = 7000;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.07, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.035);
      src.connect(flt);
      flt.connect(gain);
      gain.connect(masterGain);
      src.start(t);
    }

    function scheduleStep(s, t) {
      if (MELODY[s]) tone(hz(MELODY[s]), t, STEP * 0.75, 'square',   0.11);
      if (BASS[s])   tone(hz(BASS[s]),   t, STEP * 2.0,  'triangle', 0.20);
      if (KICK[s])   kick(t);
      if (HIHAT[s])  hihat(t);
    }

    // Scheduler: called every 50 ms, pre-fills the 300 ms lookahead window
    function scheduler() {
      if (!playing) return;
      while (nextTime < ctx.currentTime + 0.3) {
        scheduleStep(seqStep, nextTime);
        seqStep  = (seqStep + 1) % STEPS;
        nextTime += STEP;
      }
      schedulerTmr = setTimeout(scheduler, 50);
    }

    // ---- Ambient / waiting music ----
    // A slow sine-wave arpeggio in A minor pentatonic that plays
    // during the start screen and game-over overlay.

    let ambientGain    = null;  // separate gain so we can fade independently
    let ambientPlaying = false;
    let ambientTmr     = null;
    let ambientStep    = 0;
    let ambientNext    = 0;

    // A minor pentatonic — two-octave gentle sweep, then back down
    const AMBIENT_NOTES = [57, 60, 64, 69, 72, 69, 64, 60];
    const AMBIENT_STEP_DUR = 60 / 65; // quarter-note at 65 BPM (~0.923 s)

    function ensureAmbientGain() {
      ensure(); // also sets up ctx and masterGain
      if (!ambientGain) {
        ambientGain = ctx.createGain();
        ambientGain.gain.value = 0;
        ambientGain.connect(masterGain);
      }
    }

    // Sine bell tone with slow attack and long tail — sounds peaceful
    function ambientTone(freq, t, dur, vol) {
      const osc  = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(vol,    t + 0.12);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain);
      gain.connect(ambientGain);
      osc.start(t);
      osc.stop(t + dur + 0.05);
    }

    function ambientScheduler() {
      if (!ambientPlaying) return;
      while (ambientNext < ctx.currentTime + 0.6) {
        const note = AMBIENT_NOTES[ambientStep % AMBIENT_NOTES.length];
        ambientTone(hz(note),        ambientNext, AMBIENT_STEP_DUR * 0.85, 0.18);
        // Soft octave shimmer on every other note
        if (ambientStep % 2 === 0) {
          ambientTone(hz(note + 12), ambientNext + 0.04, AMBIENT_STEP_DUR * 0.6, 0.07);
        }
        // Slow bass drone on the root (A2 = MIDI 45), refreshed every 4 notes
        if (ambientStep % 4 === 0) {
          ambientTone(hz(45), ambientNext, AMBIENT_STEP_DUR * 3.5, 0.10);
        }
        ambientStep = (ambientStep + 1) % AMBIENT_NOTES.length;
        ambientNext += AMBIENT_STEP_DUR;
      }
      ambientTmr = setTimeout(ambientScheduler, 100);
    }

    return {
      /** Starts the background music loop from the beginning. */
      start() {
        ensure();
        clearTimeout(schedulerTmr);
        playing  = true;
        seqStep  = 0;
        nextTime = ctx.currentTime + 0.05;
        scheduler();
      },

      /** Stops the music without closing the AudioContext (SFX can still play). */
      stop() {
        playing = false;
        clearTimeout(schedulerTmr);
      },

      /** Starts the peaceful ambient music (fade in over ~1 s). */
      startWaiting() {
        ensureAmbientGain();
        if (ambientPlaying) return;
        ambientPlaying = true;
        ambientStep    = 0;
        ambientNext    = ctx.currentTime + 0.3;
        // Fade in the ambient gain
        ambientGain.gain.cancelScheduledValues(ctx.currentTime);
        ambientGain.gain.setValueAtTime(ambientGain.gain.value, ctx.currentTime);
        ambientGain.gain.linearRampToValueAtTime(1.0, ctx.currentTime + 1.0);
        ambientScheduler();
      },

      /** Fades out and stops the ambient music (fade over ~0.6 s). */
      stopWaiting() {
        if (!ambientPlaying) return;
        ambientPlaying = false;
        clearTimeout(ambientTmr);
        if (ambientGain) {
          ambientGain.gain.cancelScheduledValues(ctx.currentTime);
          ambientGain.gain.setValueAtTime(ambientGain.gain.value, ctx.currentTime);
          ambientGain.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.6);
        }
      },

      /** Toggles mute. Returns the new muted state (true = muted). */
      toggleMute() {
        muted = !muted;
        if (masterGain) {
          masterGain.gain.setTargetAtTime(muted ? 0 : 0.45, ctx.currentTime, 0.05);
        }
        return muted;
      },

      isMuted: () => muted,

      // ---- Sound effects ----

      /** Short ascending blip on food eaten. Pitch rises with combo level. */
      sfxEat(comboLvl) {
        if (!ctx) return;
        ensure();
        const t    = ctx.currentTime;
        const base = 440 + comboLvl * 80;
        tone(base,       t,        0.07, 'square', 0.15);
        tone(base * 1.5, t + 0.05, 0.06, 'square', 0.10);
      },

      /** Descending blip when the combo timer expires. */
      sfxComboDown() {
        if (!ctx) return;
        ensure();
        const t    = ctx.currentTime;
        const osc  = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(380, t);
        osc.frequency.exponentialRampToValueAtTime(120, t + 0.18);
        gain.gain.setValueAtTime(0.13, t);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
        osc.connect(gain);
        gain.connect(masterGain);
        osc.start(t);
        osc.stop(t + 0.22);
      },

      /** Descending arpeggio on snake death. */
      sfxDeath() {
        if (!ctx || ctx.state === 'closed') return;
        ensure();
        const t = ctx.currentTime;
        [76, 72, 69, 64, 60].forEach((note, i) => {
          tone(hz(note), t + i * 0.11, 0.14, 'square', 0.18);
        });
      },

      /**
       * Celebratory ascending bell chime for a top-10 score.
       * Five sine notes, plus a warm triangle chord underneath.
       * Total duration ≈ 1.1 s so the caller can delay startWaiting by 1.2 s.
       */
      sfxHighScore() {
        if (!ctx || ctx.state === 'closed') return;
        ensure();
        const t = ctx.currentTime;
        // Ascending arpeggio: A4 C5 E5 A5 E6
        [69, 72, 76, 81, 88].forEach((note, i) => {
          const osc  = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = hz(note);
          gain.gain.setValueAtTime(0.0001, t + i * 0.18);
          gain.gain.linearRampToValueAtTime(0.22, t + i * 0.18 + 0.04);
          gain.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.18 + 0.55);
          osc.connect(gain);
          gain.connect(masterGain);
          osc.start(t + i * 0.18);
          osc.stop(t + i * 0.18 + 0.65);
        });
        // Warm triangle chord (A minor) underneath — starts slightly after first note
        [69, 72, 76].forEach(note => {
          const osc  = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.value = hz(note);
          gain.gain.setValueAtTime(0.0001, t + 0.1);
          gain.gain.linearRampToValueAtTime(0.09, t + 0.3);
          gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.5);
          osc.connect(gain);
          gain.connect(masterGain);
          osc.start(t + 0.1);
          osc.stop(t + 1.6);
        });
      },
    };
  })();

  // ============================================================
  // DEATH
  // ============================================================
  const deathMessages = [
    "You ran into yourself. Rookie mistake.",
    "The noodle has perished. Moment of silence.",
    "Skill issue. Classic.",
    "Touch grass. Then try again.",
    "The dumpling community mourns your loss.",
    "Your ancestors are disappointed.",
    "Zero chill. All wall.",
    "Even the dumplings are laughing.",
  ];

  /**
   * Ends the game, plays the death flash, then shows either the
   * name-entry form (if the score qualifies for the top 10) or
   * the standard game-over overlay with the leaderboard.
   */
  function die() {
    alive = false;
    clearInterval(gameLoop);
    draw();
    foodTimerFillEl.style.width = '0%';
    audio.stop();
    audio.sfxDeath();
    flashDeath();

    const qualified = isTopTen(score);

    setTimeout(() => {
      overlayMsg.textContent = deathMessages[Math.floor(Math.random() * deathMessages.length)];
      finalScoreEl.textContent = `Score: ${score}  |  Best: ${topScore()}`;
      finalScoreEl.classList.remove('hidden');

      if (qualified) {
        overlayTitle.className   = 'ready';
        overlayTitle.textContent = 'TOP 10!';
        nameEntry.classList.remove('hidden');
        leaderboardEl.classList.add('hidden');
        playBtn.classList.add('hidden');
        // Play the high-score chime, then fade ambient in after it finishes
        audio.sfxHighScore();
        setTimeout(() => audio.startWaiting(), 1200);
        // Small delay so the overlay transition finishes before focusing
        setTimeout(() => playerNameInput.focus(), 60);
      } else {
        overlayTitle.className   = 'dead';
        overlayTitle.textContent = 'GAME OVER';
        nameEntry.classList.add('hidden');
        renderLeaderboard();
        playBtn.textContent = 'PLAY AGAIN';
        playBtn.classList.remove('hidden');
        audio.startWaiting();
      }

      overlay.classList.remove('hidden');
    }, 400);
  }

  /** Red flash overlay — 5 iterations, each dimmer than the last. */
  function flashDeath() {
    let flashes = 0;
    const flash = () => {
      ctx.save();
      ctx.fillStyle = `rgba(255, 40, 80, ${0.3 - flashes * 0.05})`;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
      if (++flashes < 5) setTimeout(flash, 80);
    };
    flash();
  }

  // ============================================================
  // NAME SUBMISSION
  // Handles both the OK button click and pressing Enter.
  // ============================================================

  /** Saves the score with the entered name and transitions to the leaderboard view. */
  function submitScore() {
    // Guard: only accept a submission when a real game has ended with a valid score.
    // This prevents the form being submitted before a game is played (score is
    // undefined at startup), or if somehow called in an unexpected state.
    if (!Number.isFinite(score) || score <= 0) return;

    addHighScore(playerNameInput.value, score);
    playerNameInput.value = '';

    bestEl.textContent = topScore();

    nameEntry.classList.add('hidden');
    overlayTitle.className   = 'dead';
    overlayTitle.textContent = 'GAME OVER';
    renderLeaderboard();
    playBtn.textContent = 'PLAY AGAIN';
    playBtn.classList.remove('hidden');
    audio.startWaiting();
  }

  submitNameBtn.addEventListener('click', submitScore);

  // ============================================================
  // START / RESTART
  // ============================================================
  function startGame() {
    highScores.forEach(e => delete e.isNew);
    overlay.classList.add('hidden');
    init();
    clearInterval(gameLoop);
    gameLoop = setInterval(step, currentInterval());
    audio.stopWaiting();
    audio.start();
  }

  playBtn.addEventListener('click', startGame);

  // Mute button — toggles the masterGain between 0 and 0.45
  const muteBtn = document.getElementById('muteBtn');
  muteBtn.addEventListener('click', () => {
    const nowMuted = audio.toggleMute();
    muteBtn.textContent = nowMuted ? '✕' : '♪'; // ✕ or ♪
    muteBtn.classList.toggle('muted', nowMuted);
  });

  // ============================================================
  // INPUT HANDLING
  // Both arrow keys and WASD are supported.
  // ============================================================
  const keyMap = {
    ArrowUp: 'UP', ArrowDown: 'DOWN', ArrowLeft: 'LEFT', ArrowRight: 'RIGHT',
    w: 'UP', s: 'DOWN', a: 'LEFT', d: 'RIGHT',
    W: 'UP', S: 'DOWN', A: 'LEFT', D: 'RIGHT',
  };

  /**
   * Queues a direction change, rejecting 180° reversals which
   * would cause an instant self-collision.
   */
  function changeDir(action) {
    if (action === 'UP'    && dir.y !== 1)  nextDir = { x:  0, y: -1 };
    if (action === 'DOWN'  && dir.y !== -1) nextDir = { x:  0, y:  1 };
    if (action === 'LEFT'  && dir.x !== 1)  nextDir = { x: -1, y:  0 };
    if (action === 'RIGHT' && dir.x !== -1) nextDir = { x:  1, y:  0 };
  }

  document.addEventListener('keydown', e => {
    // Don't intercept keys while the player is typing their name
    if (document.activeElement === playerNameInput) {
      if (e.key === 'Enter') submitScore();
      return;
    }

    if (e.key === 'p' || e.key === 'P') {
      if (alive) paused = !paused;
      return;
    }
    const action = keyMap[e.key];
    if (action) { e.preventDefault(); changeDir(action); }
  });

  // Mobile D-pad
  document.querySelectorAll('.dpad button').forEach(btn => {
    btn.addEventListener('click', () => changeDir(btn.dataset.dir));
  });

  // ============================================================
  // INITIAL STATE
  // Draw the empty grid and render the leaderboard (if any saved
  // scores exist) before the player starts their first game.
  // ============================================================
  (function initialDraw() {
    ctx.fillStyle = '#06060e';
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,255,255,0.025)';
    ctx.lineWidth   = 0.5;
    for (let c = 0; c <= COLS; c++) {
      ctx.beginPath(); ctx.moveTo(c * CELL, 0); ctx.lineTo(c * CELL, H); ctx.stroke();
    }
    for (let r = 0; r <= ROWS; r++) {
      ctx.beginPath(); ctx.moveTo(0, r * CELL); ctx.lineTo(W, r * CELL); ctx.stroke();
    }
  })();

  renderLeaderboard(); // show existing scores on the start screen

})();
