const WIDTH = 1280, HEIGHT = 720, WORLD_W = 2560, WORLD_H = 1800;
const GREEN = "#3DFF8F", RED = "#FF2D4B", ORANGE = "#FF9A2E", INK = "#0B0508";
const TYPES = [
    { hp: 30, speed: 110, xp: 1, r: 17 },
    { hp: 60, speed: 80, xp: 2, r: 25 },
    { hp: 20, speed: 160, xp: 2, r: 16 },
    { hp: 120, speed: 60, xp: 4, r: 28 }
];
const MODES = {
    demo: { label: "Демо", progress: 11, bossHp: 3600, finalWave: 5, heal: 3, cap: 3,
        xp: 8, xpStep: 6, steps: [20, 30, 10, 0, 30] },
    full: { label: "Полная игра", progress: 1, bossHp: 4000, finalWave: 6, heal: 5, cap: 5,
        xp: 15, xpStep: 10, steps: [15, 20, 8, 0, 25] }
};
const DEMO_WAVES = [
    [8,0,0,0], [9,1,0,0], [9,3,0,0], [9,4,1,0], [9,4,3,0],
    [8,5,4,1], [8,5,4,3], [9,6,4,3], [9,6,5,4]
];
const UPGRADES = ["Скорострельность", "Урон", "Скорость", "Целостность", "Притяжение"];
const REACTIONS = ["Бронирование", "Перехват", "Размножение"];
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const angle = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
function shuffle(items, random) {
    for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
}

// Earliest contact along the projectile's path, including point-blank shots.
function hitTime(bullet, target, dx, dy) {
    const x = bullet.x - target.x, y = bullet.y - target.y;
    const c = x*x + y*y - (bullet.r + target.r)**2;
    if (c <= 0) return 0;
    const a = dx*dx + dy*dy, b = x*dx + y*dy;
    const d = b*b - a*c;
    if (!a || d < 0) return Infinity;
    const t = (-b - Math.sqrt(d)) / a;
    return t >= 0 && t <= 1 ? t : Infinity;
}

export class Game {
    constructor(mode, storage, random = Math.random) {
        this.demo = mode === "demo";
        this.config = MODES[mode];
        this.storage = storage;
        this.random = random;
        this.saveKey = "recompilation-gdd-v1.3-" + mode;
        let saved;
        try { saved = JSON.parse(storage?.getItem(this.saveKey)); } catch {}
        const integer = (n, min, max) => Number.isSafeInteger(n) ? clamp(n, min, max) : min;
        this.meta = {
            progress: integer(saved?.progress, 0, 100),
            build: integer(saved?.build, 1, Number.MAX_SAFE_INTEGER),
            reactions: [0, 1, 2].map(i => integer(saved?.reactions?.[i], 0, this.demo ? 3 : 5)),
            time: Number.isFinite(saved?.time) ? Math.max(0, saved.time) : 0
        };
        this.startRun();
        if (this.meta.progress === 100) this.state = "won";
    }

    persist() {
        try { this.storage?.setItem(this.saveKey, JSON.stringify(this.meta)); } catch {}
    }

    restartCampaign() {
        this.meta = { progress: 0, build: 1, reactions: [0,0,0], time: 0 };
        this.persist();
        this.startRun();
    }

    startRun() {
        this.player = { x: WORLD_W/2, y: WORLD_H/2, hp: 5, r: 16, aim: 0 };
        this.levels = [0,0,0,0,0];
        this.version = this.xp = this.cleared = this.invulnerable = this.fire = this.shake = 0;
        this.startProgress = this.meta.progress;
        this.finalRun = this.startProgress === 99;
        this.enemies = [];
        this.bullets = [];
        this.drops = [];
        this.boss = this.scan = null;
        this.wave = 0;
        this.startWave();
    }

    startWave() {
        this.wave++;
        const counts = this.demo && DEMO_WAVES[this.wave - 1];
        const size = 12 + 3*(this.wave - 1) + 2*this.meta.reactions[2];
        const extra = [0, this.wave >= 3 ? Math.round(size*.25) : 0,
            this.wave >= 5 ? Math.round(size*.20) : 0, this.wave >= 7 ? Math.round(size*.15) : 0];
        extra[0] = size - extra[1] - extra[2] - extra[3];
        this.queue = shuffle((counts || extra).flatMap((n, i) => Array(n).fill(i)), this.random);
        this.interval = Math.max(this.demo ? .8 : .6, 1.5 - .05*(this.wave - 1));
        this.spawnIn = this.interval;
        this.banner = 1.5;
        this.state = "wave";
    }

    get cost() { return this.config.xp + this.config.xpStep*this.version; }
    get maxHp() { return 5 + this.levels[3]; }
    multiplier(i) { return 1 + this.levels[i]*this.config.steps[i]/100; }

    camera(bossView = 0) {
        const p = this.player, target = this.boss || p;
        return { x: clamp(p.x + (target.x - p.x)*bossView - WIDTH/2, 0, WORLD_W-WIDTH),
            y: clamp(p.y + (target.y - p.y)*bossView - HEIGHT/2, 0, WORLD_H-HEIGHT) };
    }

    spawn(type, copy = false) {
        const c = this.camera(), r = TYPES[type].r;
        const edges = [];
        if (c.x >= 80 + r) edges.push({x: c.x-80, y: c.y+this.random()*HEIGHT});
        if (c.x+WIDTH+80 <= WORLD_W-r) edges.push({x:c.x+WIDTH+80,y:c.y+this.random()*HEIGHT});
        if (c.y >= 80 + r) edges.push({x:c.x+this.random()*WIDTH,y:c.y-80});
        if (c.y+HEIGHT+80 <= WORLD_H-r) edges.push({x:c.x+this.random()*WIDTH,y:c.y+HEIGHT+80});
        const point = edges[Math.floor(this.random()*edges.length)];
        const [armor, mobility] = this.meta.reactions;
        this.enemies.push({ ...point, type, r, copy, age: 0, phase: this.random()*Math.PI*2,
            hp: TYPES[type].hp*(1+.05*(this.wave-1))*(1+armor*(this.demo ? .10 : .06)),
            speed: Math.min(220, TYPES[type].speed*Math.min(1.2, 1+.02*(this.wave-1))*(1+.03*mobility)) });
    }

    fireBullet(owner, direction, hostile) {
        this.bullets.push({x:owner.x, y:owner.y, direction, hostile, r:hostile ? 8 : 4,
            speed: hostile ? (this.demo ? 240 : 260) : 700, life: hostile ? 4 : .9});
    }

    hurt() {
        if (this.invulnerable > 0) return;
        this.player.hp--;
        this.invulnerable = 1;
        this.shake = .24;
        if (!this.player.hp) this.destroyModule();
    }

    destroyModule() {
        this.player.hp = 0;
        this.shake = .65;
        this.summary = { build: this.meta.build, waves: this.cleared,
            added: this.meta.progress - this.startProgress, version: this.version, reaction: "" };
        const reactions = this.meta.reactions;
        if (this.demo) {
            if (reactions[0] < 3) {
                reactions[0]++;
                this.summary.reaction = "+10% здоровья паразитов";
            }
        } else if (this.version > 0) {
            const counts = [this.levels[0]+this.levels[1],this.levels[2]+this.levels[4],this.levels[3]];
            const categories = [0,1,2];
            categories.sort((a,b) => counts[b]-counts[a] || reactions[a]-reactions[b]);
            let i = categories[0];
            if (reactions[i] === 5) i = reactions.indexOf(Math.min(...reactions));
            if (reactions[i] < 5) this.summary.reaction = REACTIONS[i] + " " + ++reactions[i];
        }
        this.meta.build++;
        this.persist();
        this.state = "results";
        this.timer = 15;
    }

    completeWave() {
        this.cleared++;
        this.meta.progress = Math.min(99, this.meta.progress + this.config.progress);
        if (this.cleared % this.config.heal === 0) this.player.hp = Math.min(this.maxHp, this.player.hp+1);
        this.persist();
        this.state = "break";
        this.timer = 3;
    }

    startBoss() {
        const p = this.player;
        const x = p.x + (p.x < WORLD_W/2 ? 520 : -520);
        this.boss = {x, y:clamp(p.y-180, 160, WORLD_H-160), r:160, hp:this.config.bossHp,
            phase:1, fan:this.demo ? 3.5 : 3, copies:this.demo ? 8 : 10, scan:8, recovery:0 };
        this.bullets = [];
        this.state = "intro";
        this.timer = this.demo ? 8 : 2;
        this.shake = .7;
    }

    moveToward(entity, target, speed, dt) {
        const direction = angle(entity, target);
        const step = Math.min(dist(entity, target), speed*dt);
        entity.x += Math.cos(direction)*step;
        entity.y += Math.sin(direction)*step;
    }

    updateBoss(dt) {
        const b = this.boss;
        if (!b) return;
        const hp = b.hp/this.config.bossHp;
        const phase = this.demo ? (hp <= .5 ? 2 : 1) : (hp <= .35 ? 3 : hp <= .7 ? 2 : 1);
        if (b.phase !== phase) {
            b.phase = phase;
            b.recovery = 1;
            this.bullets = this.bullets.filter(shot => !shot.hostile);
            this.scan = null;
        }
        this.moveToward(b, this.player, 30, dt);
        if (dist(b, this.player) < b.r+this.player.r) this.hurt();
        if (this.state !== "boss") return;
        if (b.recovery > 0) { b.recovery -= dt; return; }
        b.fan -= dt;
        if (b.fan <= 0) {
            b.fan = this.demo ? (phase === 2 ? 2.5 : 3.5) : (phase === 3 ? 2 : 3);
            const aim = angle(b, this.player);
            for (let i = -2; i <= 2; i++) this.fireBullet(b, aim+i*Math.PI/12, true);
        }
        if (phase >= 2 && (b.copies -= dt) <= 0) {
            b.copies = this.demo ? 8 : 10;
            for (let i = 0; i < (this.demo ? 4 : 6) && this.enemies.length < 60; i++) this.spawn(0, true);
        }
        if (phase === 3 && (b.scan -= dt) <= 0) {
            b.scan = 8;
            this.scan = { axis:this.random()<.5 ? "x" : "y", age:-1, reverse:this.random()<.5 };
        }
        if (this.scan) {
            const scan = this.scan;
            scan.age += dt;
            const size = scan.axis === "x" ? WORLD_W : WORLD_H;
            const fraction = clamp(scan.age/2, 0, 1);
            scan.position = size*(scan.reverse ? 1-fraction : fraction);
            if (scan.age >= 0 && Math.abs(scan.position-this.player[scan.axis]) < this.player.r+12) this.hurt();
            if (scan.age >= 2) this.scan = null;
        }
    }

    updateEnemies(dt) {
        const p = this.player;
        for (const e of this.enemies) {
            const aim = angle(e, p);
            this.moveToward(e, p, e.speed, dt);
            if (e.type === 2) {
                const f = Math.PI*2/1.2;
                const shift = 60*(Math.sin((e.age+dt)*f+e.phase)-Math.sin(e.age*f+e.phase));
                e.x -= Math.sin(aim)*shift;
                e.y += Math.cos(aim)*shift;
            }
            e.age += dt;
            e.x = clamp(e.x, e.r, WORLD_W-e.r);
            e.y = clamp(e.y, e.r, WORLD_H-e.r);
            if (dist(e,p) < e.r+p.r) this.hurt();
            if (this.state === "results") return;
        }
    }

    updateBullets(dt) {
        for (let i = 0; i < this.bullets.length;) {
            const shot = this.bullets[i];
            const elapsed = Math.min(dt, shot.life);
            const dx = Math.cos(shot.direction)*shot.speed*elapsed;
            const dy = Math.sin(shot.direction)*shot.speed*elapsed;
            let target = null, first = Infinity;
            const targets = shot.hostile ? [this.player] : this.boss ? [...this.enemies, this.boss] : this.enemies;
            for (const entity of targets) {
                const t = hitTime(shot, entity, dx, dy);
                if (t < first) { first = t; target = entity; }
            }
            if (target) {
                this.bullets.splice(i,1);
                if (shot.hostile) this.hurt();
                else {
                    target.hp -= 10*this.multiplier(1);
                    if (target.hp <= 0) {
                        if (target === this.boss) {
                            this.meta.progress = 100;
                            this.persist();
                            this.state = "won";
                        } else {
                            this.enemies.splice(this.enemies.indexOf(target),1);
                            if (!target.copy) {
                                for (let j = 0; j < TYPES[target.type].xp; j++) {
                                    const a = this.random()*Math.PI*2;
                                    this.drops.push({x:target.x+Math.cos(a)*12,y:target.y+Math.sin(a)*12,life:12});
                                }
                            }
                        }
                    }
                }
                if (this.state === "results" || this.state === "won") return;
                continue;
            }
            shot.x += dx;
            shot.y += dy;
            shot.life -= dt;
            if (shot.life <= 0 || shot.x < 0 || shot.x > WORLD_W || shot.y < 0 || shot.y > WORLD_H)
                this.bullets.splice(i,1);
            else i++;
        }
    }

    updateDrops(dt) {
        this.drops = this.drops.filter(drop => {
            drop.life -= dt;
            if (drop.life <= 0) return false;
            if (this.state === "break" || dist(drop,this.player) <= 120*this.multiplier(4))
                this.moveToward(drop,this.player,400,dt);
            if (dist(drop,this.player) > this.player.r+6) return true;
            this.xp++;
            return false;
        });
        this.checkUpgrade();
    }

    checkUpgrade() {
        while (this.xp >= this.cost) {
            this.xp -= this.cost;
            this.version++;
            const candidates = this.levels.flatMap((level,i) => level < this.config.cap ? [i] : []);
            if (!candidates.length) continue;
            this.choices = shuffle(candidates,this.random).slice(0,3);
            this.previous = this.state;
            this.state = "upgrade";
            this.timerLock = .3;
            return;
        }
    }

    choose(index) {
        if (this.state !== "upgrade" || this.timerLock > 0 || this.choices[index] === undefined) return;
        const type = this.choices[index];
        this.levels[type]++;
        if (type === 3) this.player.hp++;
        this.state = this.previous;
        this.checkUpgrade();
    }

    step(dt, input) {
        this.shake = Math.max(0,this.shake-dt);
        if (this.state === "pause" || this.state === "won") return;
        this.meta.time += dt;
        if (this.state === "results") {
            if ((this.timer -= dt) <= 0) this.startRun();
            return;
        }
        if (this.state === "upgrade") { this.timerLock -= dt; return; }
        this.banner -= dt;
        if (this.state === "intro") {
            if ((this.timer -= dt) <= 0) this.state = "boss";
            return;
        }
        const p = this.player, velocity = 240*this.multiplier(2);
        const length = Math.hypot(input.x,input.y) || 1;
        p.x = clamp(p.x + input.x/length*velocity*dt,p.r,WORLD_W-p.r);
        p.y = clamp(p.y + input.y/length*velocity*dt,p.r,WORLD_H-p.r);
        const camera = this.camera();
        p.aim = angle(p,{x:input.mx+camera.x,y:input.my+camera.y});
        this.invulnerable -= dt;
        this.fire = Math.max(-dt,this.fire-dt);
        if (input.shoot && this.fire <= 0) {
            this.fire += 1/(4*this.multiplier(0));
            this.fireBullet(p,p.aim,false);
        }
        if (this.state === "wave") {
            this.spawnIn -= dt;
            if (this.queue.length && this.spawnIn <= 0 && this.enemies.length < 60) {
                this.spawn(this.queue.pop());
                this.spawnIn = this.interval;
            }
        }
        this.updateEnemies(dt);
        if (this.state === "results") return;
        this.updateBoss(dt);
        if (this.state === "results") return;
        this.updateBullets(dt);
        if (this.state === "results" || this.state === "won") return;
        if (this.state === "wave" && !this.queue.length && !this.enemies.length) this.completeWave();
        this.updateDrops(dt);
        if (this.state === "break" && (this.timer -= dt) <= 0) {
            if (this.meta.progress === 99 && (!this.finalRun || this.cleared >= this.config.finalWave)) this.startBoss();
            else this.startWave();
        }
    }
}

export function mountGame() {
    const canvas = document.createElement("canvas");
    Object.assign(canvas.style, {
        position:"fixed", inset:"0", margin:"auto", zIndex:"2147483000",
        width:"min(100vw, 177.7778vh)", height:"min(100vh, 56.25vw)",
        background:"#080e17", boxShadow:"0 0 0 100vmax #05080e", touchAction:"none"
    });
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    canvas.setAttribute("aria-label","Recompilation");
    document.body.append(canvas);
    const ctx = canvas.getContext("2d", {alpha:false});
    const keys = new Set();
    const input = { x:0,y:0,mx:WIDTH/2,my:HEIGHT/2,shoot:false };
    let storage;
    try { storage = window.localStorage; } catch {}
    const sessions = new Map([["full", new Game("full", storage)]]);
    let game = sessions.get("full");
    let now = 0, last = 0, previousFocus;
    let shotRequested = false;
    let buttons = [];

    function rect(x,y,w,h,fill,stroke) {
        ctx.fillStyle = fill;
        ctx.fillRect(x,y,w,h);
        if (stroke) { ctx.strokeStyle = stroke; ctx.strokeRect(x+.5,y+.5,w-1,h-1); }
    }

    function line(x,y,endX,endY,color,width=1) {
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(x,y);
        ctx.lineTo(endX,endY);
        ctx.stroke();
        ctx.lineWidth = 1;
    }

    function circle(x,y,r,fill,stroke) {
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.arc(x,y,r,0,Math.PI*2);
        ctx.fill();
        if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
    }

    function text(label,x,y,size=18,color="#DBE8F0",align="left") {
        ctx.font = "600 " + size + "px system-ui, sans-serif";
        ctx.textAlign = align;
        ctx.textBaseline = "middle";
        ctx.fillStyle = color;
        ctx.fillText(label,x,y);
    }

    function bar(x,y,w,h,value,color) {
        rect(x,y,w,h,"#172430");
        rect(x,y,w*clamp(value,0,1),h,color);
        ctx.strokeStyle = "#6E8395";
        ctx.strokeRect(x+.5,y+.5,w-1,h-1);
    }

    function panel(title) {
        rect(0,0,WIDTH,HEIGHT,"#050810C9");
        rect(320,150,640,420,"#101924","#304759");
        text(title,640,208,34,GREEN,"center");
    }

    function button(label,x,y,w,h,action) {
        const hover = input.mx >= x && input.mx <= x+w && input.my >= y && input.my <= y+h;
        rect(x,y,w,h,hover ? "#1A3E37" : "#182832",hover ? GREEN : "#547082");
        text(label,x+w/2,y+h/2,18,hover ? GREEN : "#DBE8F0","center");
        buttons.push({x,y,w,h,action});
    }

    function avatar(p) {
        ctx.save();
        ctx.translate(p.x,p.y);
        ctx.rotate(p.aim);
        for (const side of [-1,1]) {
            for (let i=0;i<4;i++) {
                const x = 13 - i*8;
                const end = x+(1.5-i)*7;
                const stride = Math.sin(now*13+i*1.6)*2;
                line(x,side*7,end+2,side*18,GREEN,3);
                line(end+2,side*18,end+stride,side*(24+i%2*4),"#19C46B",2);
            }
        }
        circle(-8,0,13,"#075230",GREEN);
        circle(-9,0,6,GREEN);
        circle(8,0,10,"#102B26",GREEN);
        for (const side of [-1,1])
            for (let i=0;i<3;i++) circle(10+i*2,side*(6-i*2),1.2,GREEN);
        ctx.restore();
    }

    function parasite(e,p) {
        ctx.save();
        ctx.translate(e.x,e.y);
        ctx.rotate(angle(e,p));
        const r = e.r;
        if (e.type === 0) {
            for (let i=0;i<5;i++) {
                const shift = Math.sin(now*27+i*14+e.phase)*5;
                rect(-r+shift,-r+i*7,2*r-Math.abs(shift),5,i%2 ? "#C4122E" : RED);
            }
            circle(3,0,7,INK);
            circle(5,0,3,"#FFD4DB");
        } else if (e.type === 1) {
            for (let i=0;i<10;i++) {
                const a = i*Math.PI/5+now*.25;
                line(Math.cos(a)*13,Math.sin(a)*13,Math.cos(a)*r,Math.sin(a)*r,RED,4);
            }
            circle(0,0,r-6,INK,RED);
            circle(7,0,7,RED);
            circle(9,0,3,INK);
        } else if (e.type === 2) {
            ctx.beginPath();
            ctx.ellipse(0,0,14,18,0,0,Math.PI*2);
            ctx.fillStyle = "#B86674";
            ctx.fill();
            circle(6,-6,4,INK);
            circle(6,6,4,INK);
            line(-12,-13,-2,-2,INK,2);
            line(-2,-2,-7,7,INK,2);
            line(-7,7,1,16,INK,2);
        } else {
            for (let i=3;i>=0;i--)
                circle(14-12*i,Math.sin(now*8+i)*5,14-i*2,INK,RED);
            line(19,-6,29,-12,RED,4);
            line(19,6,29,12,RED,4);
            circle(16,0,3,RED);
        }
        ctx.restore();
    }

    function archivist(b) {
        const warning = b.recovery <= 0 && (b.fan < .8 || (b.phase >= 2 && b.copies < .8) || (b.phase === 3 && b.scan < .8));
        ctx.save();
        ctx.translate(b.x,b.y);
        const color = warning ? ORANGE : "#FF5C9A";
        circle(0,0,160,warning ? "#FF9A2E3A" : "#C0246F30",color);
        for (let arm=-1;arm<=1;arm+=2) {
            for (let i=0;i<7;i++)
                circle(arm*(91+i*9),8+i*12+Math.sin(now*3+i)*8,10,"#2E0B45",color);
            line(arm*145,86,arm*153,105,color,4);
        }
        rect(-104,-99,208,196,"#2E0B45",color);
        for (let i=0;i<5;i++) {
            const x=-90+i*38, y=-109-(2-Math.abs(2-i))*12;
            rect(x,y,28,21,"#C0246F",color);
            rect(x+2,y-5,13,6,color);
        }
        circle(0,-29,51,"#C0246F",color);
        circle(0,-29,42,INK,"#FF9A2E");
        circle(0,-29,23,color);
        circle(3,-29,9,INK);
        line(43,3,68,31,ORANGE,2);
        rect(-73,35,146,58,INK,color);
        for (let i=0;i<11;i++) rect(-65+i*12,39,7,17,i%2 ? "#FFC8D8" : "#FF5C9A");
        rect(-28,71,56,10,"#C0246F",color);
        ctx.restore();
    }

    function arena() {
        let reveal = 0;
        if (game.state === "intro") {
            const elapsed = (game.demo ? 8 : 2) - game.timer;
            reveal = Math.sin(Math.PI * clamp(elapsed/2,0,1));
        }
        const c = game.camera(reveal);
        const kick = 22*game.shake;
        ctx.save();
        ctx.translate(-c.x+Math.sin(now*71)*kick,-c.y+Math.cos(now*59)*kick);
        rect(0,0,WORLD_W,WORLD_H,"#0C1521","#48637A");
        for (let x=0;x<=WORLD_W;x+=64) line(x,0,x,WORLD_H,x%256 ? "#152233" : "#263749");
        for (let y=0;y<=WORLD_H;y+=64) line(0,y,WORLD_W,y,y%256 ? "#152233" : "#263749");
        for (let i=0;i<48;i++) {
            const x=(i*401)%WORLD_W,y=(i*229)%WORLD_H;
            rect(x,y,18+(i*3)%52,2,i%5 ? "#253849" : "#662043");
            rect(x+8,y+5,10,1,"#30485D");
        }
        ctx.strokeStyle = "#567082";
        ctx.lineWidth = 5;
        ctx.strokeRect(2.5,2.5,WORLD_W-5,WORLD_H-5);
        ctx.lineWidth = 1;
        if (game.scan) {
            const scan = game.scan, position = scan.position ?? 0;
            const color = scan.age < 0 ? "#FF9A2E65" : "#FF9A2EC8";
            if (scan.axis === "x") rect(position-9,0,18,WORLD_H,color);
            else rect(0,position-9,WORLD_W,18,color);
        }
        for (const drop of game.drops) {
            if (drop.life < 3 && Math.sin(now*20)<0) continue;
            ctx.save();
            ctx.translate(drop.x,drop.y);
            ctx.rotate(Math.PI/4);
            rect(-4,-4,8,8,"#9BEAFF","#D6F8FF");
            ctx.restore();
        }
        for (const e of game.enemies) parasite(e,game.player);
        if (game.boss && game.state !== "won" && game.state !== "results") archivist(game.boss);
        for (const shot of game.bullets) {
            const color = shot.hostile ? ORANGE : GREEN;
            line(shot.x,shot.y,shot.x-Math.cos(shot.direction)*13,shot.y-Math.sin(shot.direction)*13,color,shot.r);
        }
        if (game.player.hp > 0 && (game.invulnerable <= 0 || Math.sin(now*33)>0)) avatar(game.player);
        ctx.restore();
    }

    function hud() {
        const g = game;
        const clean = g.meta.progress;
        const color = clean === 99 ? (Math.sin(now*5)>0 ? ORANGE : "#BC641A") : GREEN;
        bar(400,24,480,20,clean/100,color);
        text("Очистка ядра  " + clean + "%",640,61,17,color,"center");
        text("Целостность",24,26,14,"#A6B8C2");
        for (let i=0;i<g.maxHp;i++) {
            const critical = g.player.hp === 1;
            const filled = i < g.player.hp && (!critical || Math.sin(now*12)>0);
            rect(24+30*i,39,24,24,filled ? (critical ? RED : GREEN) : "#182230","#657D91");
        }
        text("Волна " + g.wave + " · Сборка " + g.meta.build,1256,34,18,"#DBE8F0","right");
        if (g.state === "wave" && g.banner > 0)
            text("Волна " + g.wave,640,109,32,"#DBE8F0","center");
        if (g.state === "break")
            text("Передышка  " + Math.ceil(g.timer),640,109,23,"#DBE8F0","center");
        if (g.state === "intro")
            text("Главный Архивариус",640,135,40,ORANGE,"center");
        if (g.boss) {
            text("Главный Архивариус · Фаза " + g.boss.phase,640,665,16,ORANGE,"center");
            bar(340,685,600,14,g.boss.hp/g.config.bossHp,ORANGE);
            if (g.scan?.age < 0)
                text("Сканирующая линия",640,109,24,ORANGE,"center");
        } else {
            text("v1." + g.version + "   " + g.xp + " / " + g.cost,640,665,16,"#9BEAFF","center");
            bar(460,685,360,10,g.xp/g.cost,"#9BEAFF");
        }
    }

    function draw() {
        buttons = [];
        rect(0,0,WIDTH,HEIGHT,"#080E17");
        if (!game) {
            for (let x=0;x<WIDTH;x+=64) line(x,0,x,HEIGHT,"#182638");
            for (let y=0;y<HEIGHT;y+=64) line(0,y,WIDTH,y,"#182638");
            text("RECOMPILATION",640,206,64,GREEN,"center");
            text("Антивирусный модуль · Очистка Ядра Данных",640,278,20,"#A7BFCC","center");
            button("Полная игра",331,355,288,62,() => selectMode("full"));
            button("Демо · 5–15 минут",661,355,288,62,() => selectMode("demo"));
            text("WASD / стрелки — движение    •    ЛКМ — огонь    •    Esc — пауза",640,493,17,"#A7BFCC","center");
            return;
        }
        arena();
        hud();
        const g = game;
        if (g.state === "upgrade") {
            rect(0,0,WIDTH,HEIGHT,"#050810DC");
            text("Модуль v1." + g.version,640,119,38,GREEN,"center");
            text("Выбери улучшение",640,169,22,"#DBE8F0","center");
            g.choices.forEach((type,index) => {
                const x=640-g.choices.length*160+20+index*320,y=211;
                const effect=type === 3 ? "+1 максимум и лечение" : "+"+g.config.steps[type]+"% за уровень";
                const active=g.timerLock <= 0;
                rect(x,y,280,360,"#101924",active ? "#547082" : "#253848");
                text(String(index+1),x+140,y+66,40,GREEN,"center");
                text(UPGRADES[type],x+140,y+159,22,"#DBE8F0","center");
                text(g.levels[type]+" → "+(g.levels[type]+1),x+140,y+205,22,GREEN,"center");
                text(effect,x+140,y+251,17,"#A7BFCC","center");
                button("Выбрать",x+35,y+287,210,47,() => g.choose(index));
            });
        } else if (g.state === "results") {
            panel("Модуль разрушен");
            const s = g.summary;
            text("Сборка " + s.build + "   ·   Модуль v1." + s.version,640,278,21,"#DBE8F0","center");
            text("Волн пройдено: "+s.waves+"    Очистка: +"+s.added+"%",640,328,21,"#DBE8F0","center");
            text(s.reaction ? "Вирусы адаптировались: "+s.reaction : "Уровни адаптации сохранены",640,379,19,ORANGE,"center");
            button("Новый забег · Enter   "+Math.ceil(g.timer),470,446,340,58,() => g.startRun());
        } else if (g.state === "pause") {
            panel("Пауза");
            button("Продолжить · Esc",470,280,340,55,() => { g.state = previousFocus; });
            button("Главное меню",470,350,340,55,() => openMenu());
            button("Сдаться",470,420,340,55,() => g.destroyModule());
        } else if (g.state === "won") {
            panel("Ядро очищено");
            const minutes = Math.floor(g.meta.time/60), seconds = Math.floor(g.meta.time%60);
            text("Очистка 100%   ·   Забегов: "+g.meta.build,640,307,23,GREEN,"center");
            text("Время игры: "+minutes+" мин "+seconds+" сек",640,359,20,"#DBE8F0","center");
            button("Главное меню",365,436,255,58,() => openMenu());
            button("Начать заново",660,436,255,58,() => g.restartCampaign());
        } else if (g.state !== "intro") {
            const {mx:x,my:y}=input;
            circle(x,y,6,"#3DFF8F18",GREEN);
            line(x-12,y,x-5,y,GREEN);
            line(x+5,y,x+12,y,GREEN);
            line(x,y-12,x,y-5,GREEN);
            line(x,y+5,x,y+12,GREEN);
        }
    }

    function openMenu() {
        if (game.state === "pause") game.state = previousFocus;
        game.persist();
        game = null;
        input.shoot = shotRequested = false;
        keys.clear();
    }

    function selectMode(mode) {
        if (!sessions.has(mode)) sessions.set(mode,new Game(mode,storage));
        game = sessions.get(mode);
        input.shoot = shotRequested = false;
        keys.clear();
    }

    function pause() {
        if (!game) return;
        if (game.state === "pause") game.state = previousFocus;
        else if (["wave","break","boss","intro"].includes(game.state)) {
            previousFocus = game.state;
            game.state = "pause";
            input.shoot = false;
            shotRequested = false;
        }
    }

    function pointer(event) {
        const bounds = canvas.getBoundingClientRect();
        input.mx = (event.clientX-bounds.left)/bounds.width*WIDTH;
        input.my = (event.clientY-bounds.top)/bounds.height*HEIGHT;
    }

    canvas.addEventListener("pointermove",pointer);
    canvas.addEventListener("pointerdown",event => {
        if (event.button !== 0) return;
        pointer(event);
        const target = buttons.find(b => input.mx >= b.x && input.mx <= b.x+b.w && input.my >= b.y && input.my <= b.y+b.h);
        if (target) { target.action(); return; }
        input.shoot = !!game && ["wave","break","boss"].includes(game.state);
        shotRequested = input.shoot;
    });
    window.addEventListener("pointerup",() => { input.shoot = false; });
    window.addEventListener("pointercancel",() => { input.shoot = false; });
    window.addEventListener("keydown",event => {
        if (event.code.startsWith("Arrow")) event.preventDefault();
        keys.add(event.code);
        if (event.repeat) return;
        if (event.code === "Escape") pause();
        if (game?.state === "results" && event.code === "Enter") game.startRun();
        if (game?.state === "upgrade" && /^Digit[123]$/.test(event.code)) game.choose(Number(event.code.at(-1))-1);
    });
    window.addEventListener("keyup",event => keys.delete(event.code));
    window.addEventListener("blur",() => {
        keys.clear();
        input.shoot = false;
        shotRequested = false;
        if (game && ["wave","break","boss","intro"].includes(game.state)) pause();
    });

    function frame(timestamp) {
        const dt = last ? Math.min((timestamp-last)/1000,.033) : 0;
        last = timestamp;
        now = timestamp/1000;
        input.x = Number(keys.has("KeyD") || keys.has("ArrowRight"))-Number(keys.has("KeyA") || keys.has("ArrowLeft"));
        input.y = Number(keys.has("KeyS") || keys.has("ArrowDown"))-Number(keys.has("KeyW") || keys.has("ArrowUp"));
        game?.step(dt,shotRequested ? { ...input, shoot:true } : input);
        shotRequested = false;
        canvas.style.cursor = buttons.length || !game ? "default" : "none";
        draw();
        requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
}
