const list = document.getElementById("artistList");
const selectionOutput = document.getElementById("selectionOutput");
const submitButton = document.getElementById("submitSelection");
const dayButtons = document.querySelectorAll(".day-button");
const weekendButtons = document.querySelectorAll(".weekend-button");
const selectionView = document.getElementById("selectionView");
const scheduleView = document.getElementById("scheduleView");
const backToSelection = document.getElementById("backToSelection");
const scheduleTitle = document.getElementById("scheduleTitle");
const timelineGrid = document.getElementById("timelineGrid");
const timelineEvents = document.getElementById("timelineEvents");

const HOURS = [
  "12PM",
  "1PM",
  "2PM",
  "3PM",
  "4PM",
  "5PM",
  "6PM",
  "7PM",
  "8PM",
  "9PM",
  "10PM",
];

let scheduleData = null;
let selectedWeekend = "w1";
let selectedDay = "fri";
const selectedArtists = new Set();

const FRIENDS = {
  britney: { name: "Britney", color: "#4F73FF" },
  yadira: { name: "Yadira", color: "#10B6D6" },
  imelda: { name: "Imelda", color: "#F5A623" },
};

const DEMO_SELECTIONS = {
  fri: {
    britney: ["HOZIER", "LUKE COMBS", "DR. DOG"],
    yadira: ["RILO KILEY", "AMBLE", "PANDA BEAR"],
  },
  sat: {
    britney: ["SABRINA", "JAPANESE BREAKFAST", "MARINA", "DJO"],
    yadira: ["PIERCE THE VEIL", "LATIN MAFIA", "SPACEY JANE", "DJO", "DOECHII"],
  },
  sun: {
    britney: ["THE KILLERS", "MK.GEE", "FEID"],
    yadira: ["WET LEG", "LUCIUS", "CHEZILE"],
  },
};

function renderList(artists) {
  list.innerHTML = "";
  for (const name of artists) {
    const li = document.createElement("li");
    li.className = "artist-item";
    if (selectedArtists.has(name)) {
      li.classList.add("is-selected");
    }
    li.innerHTML = `<span class="artist-name">${name}</span>`;
    li.addEventListener("click", () => {
      if (selectedArtists.has(name)) {
        selectedArtists.delete(name);
        li.classList.remove("is-selected");
      } else {
        selectedArtists.add(name);
        li.classList.add("is-selected");
      }
      updateSelectionOutput();
    });
    list.appendChild(li);
  }
}

function normalizeKey(str) {
  return str.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function getWeekendDayFromUrl(url) {
  const key = normalizeKey(url);
  const weekend = key.includes("w2") ? "w2" : "w1";
  let day = "fri";
  if (key.includes("sat")) day = "sat";
  if (key.includes("sun")) day = "sun";
  return { weekend, day };
}

function buildArtistList() {
  if (!scheduleData) return [];

  const artists = [];
  Object.values(scheduleData).forEach((entry) => {
    const { weekend, day } = getWeekendDayFromUrl(entry.url || "");
    if (weekend !== selectedWeekend || day !== selectedDay) return;

    (entry.events_guess || []).forEach((ev) => {
      if (ev.artist) artists.push(ev.artist);
    });
  });

  return Array.from(new Set(artists)).sort();
}

function refreshUI() {
  const artists = buildArtistList();
  renderList(artists);
  updateSelectionOutput();
}

function updateSelectionOutput() {
  const count = selectedArtists.size;
  selectionOutput.textContent = `${count} selected`;
}

function setSelected(buttons, selectedValue, attr) {
  buttons.forEach((b) => {
    const isSelected = b.getAttribute(attr) === selectedValue;
    b.classList.toggle("is-selected", isSelected);
  });
}

function buildGrid() {
  timelineGrid.innerHTML = "";
  HOURS.forEach((label) => {
    const row = document.createElement("div");
    row.className = "timeline__row";
    row.innerHTML = `
      <div class="timeline__time">${label}</div>
      <div class="timeline__line"></div>
    `;
    timelineGrid.appendChild(row);
  });
}

function timeToMinutes(t) {
  if (!t) return null;
  const [hh, mm] = t.split(":").map(Number);
  if (!hh) return null;
  const hour = hh === 12 ? 12 : hh + 12;
  return hour * 60 + (mm || 0);
}

function assignLanes(events) {
  const lanes = [];
  const sorted = [...events].sort(
    (a, b) => timeToMinutes(a.start) - timeToMinutes(b.start)
  );

  sorted.forEach((ev) => {
    const start = timeToMinutes(ev.start);
    const end = timeToMinutes(ev.end || ev.start);
    let laneIndex = 0;

    while (true) {
      const lane = lanes[laneIndex] || [];
      const hasConflict = lane.some(
        (e) => start < timeToMinutes(e.end || e.start) && timeToMinutes(e.start) < end
      );
      if (!hasConflict) {
        lane.push(ev);
        ev.laneIndex = laneIndex;
        lanes[laneIndex] = lane;
        break;
      }
      laneIndex += 1;
    }
  });

  return { events: sorted, laneCount: Math.max(lanes.length, 1) };
}

function collectEventsForArtists(artists, friendId) {
  const events = [];
  if (!scheduleData) return events;

  Object.values(scheduleData).forEach((entry) => {
    const { weekend, day } = getWeekendDayFromUrl(entry.url || "");
    if (weekend !== selectedWeekend || day !== selectedDay) return;

    (entry.events_guess || []).forEach((ev) => {
      if (!ev.artist || !ev.start) return;
      if (!artists.includes(ev.artist)) return;
      events.push({
        artist: ev.artist,
        start: ev.start,
        end: ev.end || ev.start,
        friend: friendId,
      });
    });
  });

  return events;
}

function renderSchedule() {
  timelineEvents.innerHTML = "";
  if (!scheduleData) return;

  const events = [];
  const demoForDay = DEMO_SELECTIONS[selectedDay] || {};

  events.push(...collectEventsForArtists(demoForDay.britney || [], "britney"));
  events.push(...collectEventsForArtists(demoForDay.yadira || [], "yadira"));
  events.push(...collectEventsForArtists(Array.from(selectedArtists), "imelda"));

  const { events: laidOut, laneCount } = assignLanes(events);
  const totalMinutes = 10 * 60;
  const gridHeight = timelineGrid.getBoundingClientRect().height;
  const laneGap = 8;
  const laneWidth = (timelineEvents.clientWidth - laneGap * (laneCount - 1)) / laneCount;

  laidOut.forEach((ev) => {
    const startMinRaw = timeToMinutes(ev.start);
    const endMinRaw = timeToMinutes(ev.end || ev.start);
    if (startMinRaw == null || endMinRaw == null) return;
    const startMin = startMinRaw - 12 * 60;
    const endMin = endMinRaw - 12 * 60;
    const duration = Math.max(endMin - startMin, 30);

    const top = (startMin / totalMinutes) * gridHeight;
    const height = (duration / totalMinutes) * gridHeight;
    const left = ev.laneIndex * (laneWidth + laneGap);

    const block = document.createElement("div");
    block.className = "event-block";
    block.style.top = `${top}px`;
    block.style.height = `${height}px`;
    block.style.left = `${left}px`;
    block.style.width = `${laneWidth}px`;
    block.style.background = FRIENDS[ev.friend]?.color || "#4f73ff";
    block.textContent = ev.artist;
    timelineEvents.appendChild(block);
  });
}

dayButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    selectedDay = btn.dataset.day;
    setSelected(dayButtons, selectedDay, "data-day");
    refreshUI();
  });
});

weekendButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    selectedWeekend = btn.dataset.weekend;
    setSelected(weekendButtons, selectedWeekend, "data-weekend");
    refreshUI();
  });
});

fetch("schedule_ocr_raw.json")
  .then((res) => res.json())
  .then((data) => {
    scheduleData = data;
    refreshUI();
    buildGrid();
    scheduleView.classList.remove("is-active");
    selectionView.classList.add("is-active");
  })
  .catch(() => {
    renderList(["Failed to load schedule_ocr_raw.json"]);
  });

submitButton.addEventListener("click", () => {
  const selected = Array.from(selectedArtists).sort();
  if (!selected.length) {
    selectionOutput.textContent = "0 selected";
    return;
  }
  scheduleTitle.textContent = `${selectedWeekend.toUpperCase()} ${selectedDay.toUpperCase()} Schedule`;
  selectionView.classList.remove("is-active");
  scheduleView.classList.add("is-active");
  renderSchedule();
});

backToSelection.addEventListener("click", () => {
  scheduleView.classList.remove("is-active");
  selectionView.classList.add("is-active");
});
