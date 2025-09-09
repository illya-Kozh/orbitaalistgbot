// Simple front-end demo of a candlestick crash game
// No backend — balances and inventory are local for demo purposes.

const canvas = document.getElementById('chart');
const ctx = canvas.getContext('2d');
const playBtn = document.getElementById('playBtn');
const betModal = document.getElementById('betModal');
const depositBtn = document.getElementById('depositBtn');
const balanceLabel = document.getElementById('balanceLabel');
const tonTabBtn = document.querySelector('.tab[data-tab="ton"]');
const giftsTabBtn = document.querySelector('.tab[data-tab="gifts"]');
const tonTab = document.getElementById('tonTab');
const giftsTab = document.getElementById('giftsTab');
const tonInput = document.getElementById('tonInput');
const buyTonBtn = document.getElementById('buyTonBtn');
const giftsGrid = document.getElementById('giftsGrid');
const buyGiftBtn = document.getElementById('buyGiftBtn');
const historyRow = document.getElementById('history');
const liveXEl = document.getElementById('liveX');
const cashoutBtn = document.getElementById('cashoutBtn');

// Demo state
let balance = 100.0; // demo balance
let inventory = [
  { id: 1, name: "Gift Box A", value: 0.5 },
  { id: 2, name: "Gift Box B", value: 1.0 },
  { id: 3, name: "Gift Box C", value: 2.0 },
  { id: 4, name: "Gift Box D", value: 5.0 },
];
let selectedGiftId = null;

// Game state
const STATE = { IDLE: 'idle', RUNNING: 'running', CRASHED: 'crashed' };
let gameState = STATE.IDLE;
let currentMultiplier = 1.0;
let crashPoint = 0; // where it will crash
let betType = null; // 'ton' or 'gift'
let stake = 0; // TON locked
let runStartTs = 0;
let animationId = null;
let candles = []; // list of candle objects
const MAX_HISTORY = 10;

// Canvas logical size
const W = canvas.width;
const H = canvas.height;

// Candle drawing helpers
function resetChart(){
  candles = [];
  ctx.clearRect(0,0,W,H);
  drawAxes();
}

function drawAxes(){
  // faint borders to blend with bg grid if needed
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.strokeRect(8,8,W-16,H-16);
  ctx.restore();
}

function addCandle({open,close,high,low,green}){
  candles.push({open,close,high,low,green});
  if(candles.length > 60) candles.shift();
}

function drawCandles(){
  ctx.clearRect(0,0,W,H);
  drawAxes();
  const n = candles.length;
  if(n===0) return;
  const padL = 30, padR = 10, padT = 16, padB = 22;
  const viewW = W - padL - padR;
  const viewH = H - padT - padB;
  const cw = Math.max(6, Math.floor(viewW / Math.max(20, n))); // candle width

  // find min/max
  let min = Infinity, max = -Infinity;
  for(const c of candles){
    if(c.low < min) min = c.low;
    if(c.high > max) max = c.high;
  }
  if(min===max){ min-=1; max+=1; }
  const scaleY = (val)=> {
    const t = (val - min) / (max - min);
    return padT + (1 - t) * viewH;
  };

  // draw candles
  let x = padL + Math.max(0, viewW - cw*n);
  for(const c of candles){
    const color = c.green ? '#22c55e' : '#ef4444';
    const xCenter = x + cw/2;

    // wick
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.moveTo(xCenter, scaleY(c.high));
    ctx.lineTo(xCenter, scaleY(c.low));
    ctx.stroke();

    // body (solid)
    const y1 = scaleY(c.open);
    const y2 = scaleY(c.close);
    const top = Math.min(y1,y2);
    const h = Math.max(2, Math.abs(y2-y1));
    ctx.fillStyle = color;
    ctx.fillRect(x+1, top, cw-2, h);

    x += cw + 2;
  }
}

// Crash distribution: heavily biased to low values (instant or ~1.2–2.0x), max 10x
function sampleCrashPoint(){
  // mixture: 15% instant crash (<= 1.0), 65% low (1.1–2.0), 20% tail (2–10)
  const r = Math.random();
  if(r < 0.15) return +(Math.random()*0.9 + 0.1).toFixed(2); // 0.1–1.0
  if(r < 0.80) return +(Math.random()*0.9 + 1.1).toFixed(2); // 1.1–2.0
  // tail (skewed toward lower part of 2–10)
  const t = Math.random();
  const val = 2 + Math.pow(t, 2.2) * 8; // 2..10, more mass near 2–4
  return +val.toFixed(2);
}

// Growth speed: reach 10x in few seconds
const TICK_MS = 50;
function growthStep(mult){
  // multiply by a factor so it can reach 10x within ~3–6s typical
  // we increase faster at low x, slower at high x for better feel
  const base = 1 + 0.032; // ~3.2% per tick
  const damping = 1 - Math.min(0.7, (mult-1)/12); // reduce as mult grows
  return mult * (base * damping);
}

// Start a new round
function startRound(){
  if(gameState === STATE.RUNNING) return;
  gameState = STATE.RUNNING;
  currentMultiplier = 1.0;
  crashPoint = sampleCrashPoint();
  runStartTs = performance.now();
  liveXEl.textContent = currentMultiplier.toFixed(2)+'x';
  cashoutBtn.disabled = false;
  resetChart();

  // seed first candle
  addCandle({open:1, close:1.02, high:1.05, low:0.99, green:true});
  drawCandles();
  loop();
}

function endRound(crashed=true){
  cancelAnimationFrame(animationId);
  animationId = null;
  gameState = STATE.CRASHED;
  cashoutBtn.disabled = true;

  // push final X into history (only crash point shown, per spec)
  pushHistoryChip(crashPoint);

  // clear stake if lost
  if(crashed){
    stake = 0;
    betType = null;
  }
  // auto reset to idle after short delay
  setTimeout(()=>{
    gameState = STATE.IDLE;
    stake = 0; betType = null;
    currentMultiplier = 1.0;
    liveXEl.textContent = '1.00x';
  }, 900);
}

function loop(){
  animationId = requestAnimationFrame(loop);
  const now = performance.now();
  const dt = now - runStartTs;
  // update multiplier faster
  currentMultiplier = growthStep(currentMultiplier);

  // Extend candles smoothly
  const last = candles[candles.length-1] || {open:1, close:1, high:1, low:1, green:true};
  const nextClose = currentMultiplier;
  const green = nextClose >= last.close;
  const high = Math.max(last.high, nextClose);
  const low = Math.min(last.low, nextClose);
  // periodically start a new candle
  if(candles.length===0 || candles.length % 6 !== 0){
    // update current candle
    candles[candles.length-1] = {open:last.open, close:nextClose, high, low, green};
  }else{
    addCandle({open:last.close, close:nextClose, high:Math.max(last.close,nextClose), low:Math.min(last.close,nextClose), green});
  }
  drawCandles();

  // update live x
  liveXEl.textContent = currentMultiplier.toFixed(2)+'x';

  // Crash?
  if(currentMultiplier >= crashPoint || currentMultiplier >= 10){
    // hard crash
    endRound(true);
  }
}

// History chips
function pushHistoryChip(x){
  const chip = document.createElement('div');
  chip.className = 'chip';
  chip.textContent = x.toFixed(2)+'x';
  historyRow.appendChild(chip);
  // keep last 10
  while(historyRow.children.length > 10){
    historyRow.removeChild(historyRow.firstElementChild);
  }
  // auto scroll to right
  historyRow.scrollLeft = historyRow.scrollWidth;
}

// Modal toggles
function openModal(){
  betModal.classList.remove('hidden');
}
function closeModal(){
  betModal.classList.add('hidden');
  selectedGiftId = null;
  updateGiftSelectionState();
}
playBtn.addEventListener('click', openModal);
betModal.addEventListener('click', (e)=>{
  if(e.target === betModal) closeModal();
});

// Tabs
function setTab(tab){
  if(tab==='ton'){
    tonTabBtn.classList.add('active');
    giftsTabBtn.classList.remove('active');
    tonTab.classList.remove('hidden');
    giftsTab.classList.add('hidden');
  }else{
    giftsTabBtn.classList.add('active');
    tonTabBtn.classList.remove('active');
    giftsTab.classList.remove('hidden');
    tonTab.classList.add('hidden');
  }
}
tonTabBtn.addEventListener('click', ()=>setTab('ton'));
giftsTabBtn.addEventListener('click', ()=>setTab('gifts'));

// Deposit
depositBtn.addEventListener('click', ()=>{
  const add = parseFloat(prompt('Add TON to balance:', '10'));
  if(!isNaN(add) && add>0){
    balance += add;
    renderBalance();
  }
});

function renderBalance(){
  balanceLabel.textContent = balance.toFixed(1) + ' TON';
}
renderBalance();

// Gifts grid render
function renderGifts(){
  giftsGrid.innerHTML = '';
  inventory.forEach(g=>{
    const el = document.createElement('div');
    el.className = 'gift' + (selectedGiftId===g.id ? ' selected' : '');
    el.innerHTML = `<div class="gift-name">${g.name}</div><div class="gift-val">${g.value} TON</div>`;
    el.addEventListener('click', ()=>{
      selectedGiftId = (selectedGiftId===g.id? null : g.id);
      updateGiftSelectionState();
    });
    giftsGrid.appendChild(el);
  });
}
function updateGiftSelectionState(){
  renderGifts();
  buyGiftBtn.disabled = (selectedGiftId==null);
}
renderGifts();

// Buy with TON
buyTonBtn.addEventListener('click', ()=>{
  const amt = parseFloat(tonInput.value);
  if(isNaN(amt) || amt<=0){
    alert('Enter valid TON amount');
    return;
  }
  if(amt > balance){
    alert('Not enough balance');
    return;
  }
  balance -= amt;
  renderBalance();
  betType = 'ton';
  stake = amt;
  closeModal();
  startRound();
});

// Buy with selected Gift
buyGiftBtn.addEventListener('click', ()=>{
  if(selectedGiftId==null) return;
  const idx = inventory.findIndex(g=>g.id===selectedGiftId);
  if(idx<0) return;
  const gift = inventory[idx];
  // remove from inventory and use its value as stake
  inventory.splice(idx,1);
  renderGifts();
  betType = 'gift';
  stake = gift.value;
  closeModal();
  startRound();
});

// Cashout (small icon bottom-right)
cashoutBtn.addEventListener('click', ()=>{
  if(gameState!==STATE.RUNNING) return;
  // credit bet*currentMultiplier
  const win = stake * currentMultiplier;
  balance += win;
  renderBalance();
  // record crash x as current for history visual alignment of "where stopped"
  pushHistoryChip(currentMultiplier);
  endRound(false); // not crashed (player cashed out)
});

// Initialize chart frame
resetChart();
drawCandles();
