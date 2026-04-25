// app.js - VoltSpace Live Core Logic

class VoltSpaceLive {
  constructor() {
    this.initState();
    
    // Hardware Input State (Channel A and Channel B)
    this.inputs = {
      'A': { potVal: 0 },
      'B': { potVal: 0 }
    };

    // Settings & Globals
    this.tariff = 8; // ₹ per kWh
    this.threshold = 3000; // Overload threshold (W)
    this.timeScale = 3600; // 1s = 1hr
    this.totalLoad = 0;
    this.totalEnergy = 0;
    this.totalCost = 0;
    
    this.isHardwareConnected = false;
    this.port = null;
    this.reader = null;

    this.charts = { pie: null, line: null, bar: null };
    this.simulationInterval = null;
    
    // Setup UI globally so HTML onclick handlers work
    window.ui = {
      switchTab: (tabId) => {
        document.querySelectorAll('.tab-pane').forEach(el => el.classList.remove('active'));
        document.querySelectorAll('.nav-item').forEach(el => el.classList.remove('active'));
        document.getElementById(`tab-${tabId}`).classList.add('active');
        if (event) event.currentTarget.classList.add('active');
      },
      openModal: () => {
        document.getElementById('addUserModal').classList.remove('hidden');
        document.getElementById('newUserName').value = '';
      },
      closeModal: () => document.getElementById('addUserModal').classList.add('hidden')
    };

    this.init();
  }

  initState() {
    try {
      let saved = localStorage.getItem('voltspace_live_profiles');
      if (saved) {
        this.profiles = JSON.parse(saved);
        // Ensure legacy data is upgraded
        if (!Array.isArray(this.profiles) || this.profiles.length === 0) throw new Error("Invalid state");
        // Upgrade legacy '1'/'2' channels to 'A'/'B' if they exist
        this.profiles.forEach(p => {
          if (p.channel === '1') p.channel = 'A';
          if (p.channel === '2') p.channel = 'B';
          if (!p.history) p.history = Array(15).fill(0);
        });
      } else {
        throw new Error("No data");
      }
    } catch(e) {
      console.log("Resetting to default state.");
      this.profiles = [
        { id: 'p' + Date.now(), name: 'Rahul', color: '#b026ff', channel: 'A', load: 0, energy: 0, cost: 0, points: 500, streak: 0, history: Array(15).fill(0) },
        { id: 'p' + (Date.now()+1), name: 'Priya', color: '#00ffff', channel: 'B', load: 0, energy: 0, cost: 0, points: 500, streak: 0, history: Array(15).fill(0) }
      ];
    }
  }

  init() {
    this.initCharts();
    this.checkNightMode();
    this.renderProfiles();
    this.startEngine();
    
    setInterval(() => this.checkNightMode(), 60000);
  }

  // --- ENGINE ---
  startEngine() {
    this.simulationInterval = setInterval(() => this.tick(), 100);
  }

  tick() {
    // 1. Hardware Drift Simulation
    if (!this.isHardwareConnected) {
      ['A', 'B'].forEach(ch => {
        let drift = (Math.random() - 0.5) * 500; 
        this.inputs[ch].potVal = Math.max(0, Math.min(4095, this.inputs[ch].potVal + drift));
      });
    }

    this.totalLoad = 0;

    // 2. Profile Processing
    this.profiles.forEach(p => {
      if (p.channel === 'A' || p.channel === 'B') {
        let potVal = this.inputs[p.channel].potVal;
        let pct = potVal / 4095;
        
        let load = 0;
        if (pct < 0.25) load = 5; // Phone
        else if (pct < 0.50) load = 120; // Fan + Laptop
        else load = 1800 + (Math.random()*200); // AC/Geyser + noise

        p.load = load + (Math.random() * 5 - 2.5); 
        this.totalLoad += p.load;

        // Energy (kWh) -> Time Scaling
        let hoursPassed = (0.1 / 3600) * this.timeScale; 
        p.energy += (p.load / 1000) * hoursPassed;
        p.cost = p.energy * this.tariff;

        // Gamification
        if (p.load > 1500) {
          p.streak = 0; 
          if (Math.random() < 0.05) p.points -= 2; 
        } else if (p.load < 200 && p.load > 0) {
          if (Math.random() < 0.05) {
            p.points += 1;
            p.streak += 1;
          }
        }
      } else {
        p.load = 0; 
      }
    });

    this.totalEnergy = this.profiles.reduce((acc, p) => acc + p.energy, 0);
    this.totalCost = this.profiles.reduce((acc, p) => acc + p.cost, 0);

    // Occasional history record (every 10 ticks = 1 sec)
    if (Math.random() < 0.1) {
      this.profiles.forEach(p => {
        p.history.push(p.cost);
        if (p.history.length > 15) p.history.shift();
      });
      this.updateCharts();
      this.updateGamification();
    }

    this.updateDashboard();
    this.generateSmartSuggestions();
    
    // Auto-save rarely
    if (Math.random() < 0.05) this.saveData();
  }

  // --- HARDWARE ---
  async connectHardware() {
    try {
      this.port = await navigator.serial.requestPort();
      await this.port.open({ baudRate: 115200 });
      this.isHardwareConnected = true;
      document.getElementById('hardwareStatus').innerHTML = '<span class="status-dot green"></span> ESP32 Connected';
      document.getElementById('btnConnect').style.display = 'none';
      this.readSerial();
    } catch (e) {
      console.error('Serial connection failed', e);
      alert('Could not connect to hardware. Running in simulation mode.');
    }
  }

  async readSerial() {
    const textDecoder = new TextDecoderStream();
    this.port.readable.pipeTo(textDecoder.writable);
    this.reader = textDecoder.readable.getReader();

    try {
      let buffer = '';
      while (true) {
        const { value, done } = await this.reader.read();
        if (done) break;
        buffer += value;
        let lines = buffer.split('\\n');
        buffer = lines.pop(); 
        for (let line of lines) {
          try {
            // Expecting JSON: {"A": 2048, "B": 1024}
            let data = JSON.parse(line.trim());
            if (data.A !== undefined) this.inputs['A'].potVal = data.A;
            if (data.B !== undefined) this.inputs['B'].potVal = data.B;
          } catch(e) { } 
        }
      }
    } catch (e) {
      console.error(e);
      this.isHardwareConnected = false;
      document.getElementById('hardwareStatus').innerHTML = '<span class="status-dot red"></span> Hardware Disconnected';
      document.getElementById('btnConnect').style.display = 'block';
    }
  }

  // --- UI UPDATES ---
  updateDashboard() {
    document.getElementById('valTotalLoad').innerText = Math.round(this.totalLoad);
    document.getElementById('valTotalEnergy').innerText = this.totalEnergy.toFixed(2);
    document.getElementById('valTotalCost').innerText = this.totalCost.toFixed(2);
    document.getElementById('valProjected').innerText = (this.totalCost * 30).toFixed(2);

    // Update Load Bar
    let loadPct = Math.min(100, (this.totalLoad / 4000) * 100);
    let bar = document.getElementById('totalLoadBar');
    bar.style.width = loadPct + '%';
    bar.className = 'load-bar ' + (this.totalLoad > this.threshold ? 'fill-red' : 'fill-purple');

    // Overload Warning
    let alertBanner = document.getElementById('alertBanner');
    if (this.totalLoad > this.threshold) {
      alertBanner.classList.remove('hidden');
    } else {
      alertBanner.classList.add('hidden');
    }

    // OLED Update
    let chA = this.profiles.find(p => p.channel === 'A');
    let chB = this.profiles.find(p => p.channel === 'B');
    
    document.getElementById('oledCHA').innerText = `CH A: ${chA ? chA.name.substring(0,6) : 'IDLE'} ${chA ? Math.round(chA.load)+'W' : ''}`;
    document.getElementById('oledCHB').innerText = `CH B: ${chB ? chB.name.substring(0,6) : 'IDLE'} ${chB ? Math.round(chB.load)+'W' : ''}`;
    document.getElementById('oledTot').innerText = `TOT: ${this.totalCost.toFixed(2)} INR`;

    // Users Grid Update (only if tab is active to save DOM paints)
    if (document.getElementById('tab-profiles').classList.contains('active')) {
      this.profiles.forEach(p => {
        let elLoad = document.getElementById(`p-load-${p.id}`);
        let elCost = document.getElementById(`p-cost-${p.id}`);
        let elEnergy = document.getElementById(`p-energy-${p.id}`);
        let elApp = document.getElementById(`p-app-${p.id}`);
        
        if(elLoad) elLoad.innerText = Math.round(p.load);
        if(elCost) elCost.innerText = p.cost.toFixed(2);
        if(elEnergy) elEnergy.innerText = p.energy.toFixed(2);
        
        let app = 'Idle';
        if(p.load > 1500) app = 'AC/Geyser';
        else if(p.load > 100) app = 'Laptop/Fan';
        else if(p.load > 0) app = 'Phone Charger';
        if(elApp) elApp.innerText = app;
      });
    }
  }

  generateSmartSuggestions() {
    let suggBanner = document.getElementById('suggestionBanner');
    let suggText = document.getElementById('suggestionText');
    
    let highest = [...this.profiles].sort((a,b) => b.load - a.load)[0];
    
    if (highest && highest.load > 1500) {
      let potentialSavings = ((highest.load / 1000) * this.tariff).toFixed(2);
      suggText.innerHTML = `<strong>${highest.name}</strong>, turning off the AC/Geyser now could save ₹${potentialSavings} per hour!`;
      suggBanner.classList.remove('hidden');
    } else if (highest && highest.load === 0) {
      suggBanner.classList.add('hidden');
    } else {
      if (Math.random() < 0.01) {
        suggText.innerHTML = `Great job! Current loads are low and efficient.`;
        suggBanner.classList.remove('hidden');
      }
    }
  }

  updateGamification() {
    let sorted = [...this.profiles].sort((a,b) => b.points - a.points);
    let html = '';
    sorted.forEach((p, i) => {
      let medal = i===0 ? 'text-yellow' : 'text-secondary';
      html += `
        <div class="leaderboard-item">
          <div><i class="fa-solid fa-medal ${medal}"></i> ${p.name} <span style="font-size:10px; color:#666; margin-left:6px">🔥 ${p.streak}</span></div>
          <div class="text-cyan" style="font-weight:700">${p.points} pts</div>
        </div>
      `;
    });
    document.getElementById('leaderboardList').innerHTML = html;

    let bestPoints = sorted[0];
    let highestStreak = [...this.profiles].sort((a,b) => b.streak - a.streak)[0];
    let powerBeast = [...this.profiles].sort((a,b) => b.energy - a.energy)[0];
    
    let badgesHtml = '';
    if (bestPoints) badgesHtml += `<div class="badge"><i class="fa-solid fa-leaf text-green"></i>Eco Saver<br><small>${bestPoints.name}</small></div>`;
    if (highestStreak && highestStreak.streak > 20) badgesHtml += `<div class="badge"><i class="fa-solid fa-fire text-yellow"></i>Streaker<br><small>${highestStreak.name}</small></div>`;
    if (powerBeast && powerBeast.energy > 5) badgesHtml += `<div class="badge"><i class="fa-solid fa-bolt text-purple"></i>Power Beast<br><small>${powerBeast.name}</small></div>`;
    
    document.getElementById('badgesList').innerHTML = badgesHtml;
  }

  renderProfiles() {
    let grid = document.getElementById('usersGrid');
    grid.innerHTML = '';
    this.profiles.forEach(p => {
      let channelBadge = p.channel !== 'none' ? `<span class="channel-badge">CH ${p.channel}</span>` : '';
      grid.innerHTML += `
        <div class="glass-panel user-card" style="--user-color: ${p.color}; --user-color-glow: ${p.color}66">
          <div class="user-header">
            <div class="avatar">${p.name.charAt(0)}</div>
            <div>
              <h3 style="font-size:20px">${p.name} ${channelBadge}</h3>
              <div class="text-secondary" style="font-size:12px">Eco Points: <span class="text-cyan">${p.points}</span></div>
            </div>
            <button class="btn-secondary" style="margin-left:auto; padding:8px" onclick="window.app.deleteProfile('${p.id}')">
              <i class="fa-solid fa-trash"></i>
            </button>
          </div>
          
          <div class="metrics-grid" style="grid-template-columns: 1fr 1fr; margin-bottom: 16px">
            <div>
              <div class="text-secondary" style="font-size:12px">Current Load</div>
              <div class="text-cyan" style="font-size:28px; font-weight:bold"><span id="p-load-${p.id}">0</span>W</div>
              <div class="text-primary" style="font-size:12px; margin-top: 4px"><i class="fa-solid fa-plug text-purple"></i> <span id="p-app-${p.id}">Idle</span></div>
            </div>
            <div>
               <div class="text-secondary" style="font-size:12px">Cost & Energy</div>
               <div class="text-green" style="font-size:20px; font-weight:bold">₹<span id="p-cost-${p.id}">${p.cost.toFixed(2)}</span></div>
               <div class="text-secondary" style="font-size:12px"><span id="p-energy-${p.id}">${p.energy.toFixed(2)}</span> kWh</div>
            </div>
          </div>
          
          <div class="channel-assign">
            <label style="font-size:12px; color:var(--text-secondary); display:block; margin-bottom:4px">Assign to Hardware Input</label>
            <select onchange="window.app.assignChannel('${p.id}', this.value)">
              <option value="none" ${p.channel === 'none' ? 'selected' : ''}>Unassigned</option>
              <option value="A" ${p.channel === 'A' ? 'selected' : ''}>Channel A (GPIO 34)</option>
              <option value="B" ${p.channel === 'B' ? 'selected' : ''}>Channel B (GPIO 35)</option>
            </select>
          </div>
        </div>
      `;
    });
  }

  // --- ACTIONS ---
  assignChannel(profileId, channel) {
    let profile = this.profiles.find(p => p.id === profileId);
    if (profile) {
      if (channel !== 'none') {
        // Unassign any other profile that currently has this channel
        this.profiles.forEach(p => { 
          if (p.channel === channel && p.id !== profileId) p.channel = 'none'; 
        });
      }
      profile.channel = channel;
      this.saveData();
      this.renderProfiles(); // Re-render to show updated badges & dropdowns
      this.updateCharts();
    }
  }

  addProfile() {
    let name = document.getElementById('newUserName').value.trim() || 'New User';
    let color = document.getElementById('newUserColor').value;
    
    this.profiles.push({
      id: 'p' + Date.now(),
      name: name, 
      color: color, 
      channel: 'none', 
      load: 0, energy: 0, cost: 0, points: 500, streak: 0,
      history: Array(15).fill(0)
    });
    
    this.renderProfiles();
    this.updateCharts();
    window.ui.closeModal();
    this.saveData();
  }

  deleteProfile(id) {
    this.profiles = this.profiles.filter(p => p.id !== id);
    this.renderProfiles();
    this.updateCharts();
    this.saveData();
  }

  saveSettings() {
    this.tariff = parseFloat(document.getElementById('inputTariff').value) || 8;
    this.threshold = parseFloat(document.getElementById('inputThreshold').value) || 3000;
    this.timeScale = parseInt(document.getElementById('inputTimeScale').value) || 3600;
    alert('Settings Saved!');
  }

  downloadBill() {
    let txt = "=== VOLTSPACE LIVE BILL ===\\n\\n";
    txt += `Total Energy: ${this.totalEnergy.toFixed(2)} kWh\\n`;
    txt += `Total Cost: ₹${this.totalCost.toFixed(2)}\\n\\n`;
    txt += "--- INDIVIDUAL BREAKDOWN ---\\n\\n";
    this.profiles.forEach(p => {
      txt += `Profile: ${p.name}\\n`;
      txt += `  Energy: ${p.energy.toFixed(2)} kWh\\n`;
      txt += `  Cost: ₹${p.cost.toFixed(2)}\\n`;
      txt += `  Efficiency Score: ${p.points} pts\\n\\n`;
    });
    
    const blob = new Blob([txt], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `VoltSpace_Bill.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  checkNightMode() {
    let hour = new Date().getHours();
    if (hour >= 18 || hour < 6) {
      document.body.classList.add('night-mode');
    } else {
      document.body.classList.remove('night-mode');
    }
  }

  saveData() {
    localStorage.setItem('voltspace_live_profiles', JSON.stringify(this.profiles));
  }

  // --- CHART.JS ---
  initCharts() {
    Chart.defaults.color = '#94a3b8';
    Chart.defaults.font.family = 'Outfit';

    // Pie Chart
    const ctxPie = document.getElementById('pieChart').getContext('2d');
    this.charts.pie = new Chart(ctxPie, {
      type: 'doughnut',
      data: { labels: [], datasets: [{ data: [], backgroundColor: [], borderWidth: 0 }] },
      options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'right', labels: { color: '#f8fafc' } } } }
    });

    // Line Chart
    const ctxLine = document.getElementById('lineChart').getContext('2d');
    this.charts.line = new Chart(ctxLine, {
      type: 'line',
      data: { labels: Array(15).fill(''), datasets: [] },
      options: { 
        responsive: true, maintainAspectRatio: false,
        scales: { x: { display: false }, y: { grid: { color: 'rgba(255,255,255,0.05)' } } }
      }
    });

    // Bar Chart
    const ctxBar = document.getElementById('barChart').getContext('2d');
    this.charts.bar = new Chart(ctxBar, {
      type: 'bar',
      data: { labels: [], datasets: [{ label: 'Energy (kWh)', data: [], backgroundColor: [] }] },
      options: { 
        responsive: true, maintainAspectRatio: false,
        scales: { y: { grid: { color: 'rgba(255,255,255,0.05)' } } },
        plugins: { legend: { display: false } }
      }
    });
    
    this.updateCharts();
  }

  updateCharts() {
    if (!this.charts.pie) return;

    let names = this.profiles.map(p => p.name);
    let colors = this.profiles.map(p => p.color);
    let costs = this.profiles.map(p => p.cost);
    let energies = this.profiles.map(p => p.energy);

    // Pie Update
    this.charts.pie.data.labels = names;
    this.charts.pie.data.datasets[0].data = costs;
    this.charts.pie.data.datasets[0].backgroundColor = colors;
    this.charts.pie.update();

    // Bar Update
    this.charts.bar.data.labels = names;
    this.charts.bar.data.datasets[0].data = energies;
    this.charts.bar.data.datasets[0].backgroundColor = colors;
    this.charts.bar.update();

    // Line Update
    this.charts.line.data.datasets = this.profiles.map(p => ({
      label: p.name,
      data: p.history || [],
      borderColor: p.color,
      tension: 0.4,
      pointRadius: 0,
      borderWidth: 2
    }));
    this.charts.line.update();
  }
}

// Ensure execution is synchronous and safe
window.app = new VoltSpaceLive();
