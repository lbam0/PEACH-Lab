'use strict';

const PERIODS = ['08:00','09:00','10:10','11:10','13:00','14:00','15:10','16:10','17:10','18:40','19:40','20:40',null,null,null];
const STANDARD_PERIOD_COUNT = 12;
const DAYS = '一二三四五六日';
const WEEK_COUNT = 18;
const COLORS = [
  ['#f6e5e9','#93455a','#632338'], ['#e1efe8','#4b826c','#235741'],
  ['#e4edf7','#5280ad','#254e74'], ['#f6ecd9','#a67742','#6f4a24'],
  ['#ede7f7','#8166aa','#533b78'], ['#f4e7de','#a26753','#743f29']
];
const STORAGE_KEY = 'pku-planner-2027-spring-v1';

function normalize(value) {
  return String(value ?? '').normalize('NFKC').replace(/[－–—～~至]/g, '-').trim();
}

function parseWeeks(value) {
  const clean = normalize(value).replace(/\s/g, '').replace(/\(?[单双]周\)?$/,'');
  if (!clean || ['未知', '待定', '全周', '每周', '全学期', '-'].includes(clean)) return null;
  const matches = clean.match(/^\d+(?:-\d+)?周?(?:[,、]\d+(?:-\d+)?周?)*$/);
  if (!matches) return null;
  const result = new Set();
  for (const piece of clean.replace(/周/g, '').split(/[,、]/)) {
    const [start, end = start] = piece.split('-').map(Number);
    if (start < 1 || end > WEEK_COUNT || start > end) return null;
    for (let week = start; week <= end; week++) result.add(week);
  }
  return [...result].sort((a,b) => a-b);
}

function parityFor(raw) {
  if (/(?:单周|奇数周|\(单\)|单(?=\s|[,;、]|$))/.test(raw)) return 1;
  if (/(?:双周|偶数周|\(双\)|双(?=\s|[,;、]|$))/.test(raw)) return 2;
  return 0;
}

function readTimes(raw, weeksRaw) {
  const clean = normalize(raw);
  if (!clean || /^(待定|无|另行通知|未排课|-)$/.test(clean)) return {slots:[], partial:false};
  const dayPattern = /(?:星期|礼拜|周)([一二三四五六日天1-7])(?=\s|第|[0-9(,、:])/g;
  const positions = [...clean.matchAll(dayPattern)];
  const slots = [];
  let partial = false;
  const courseWeeks = parseWeeks(weeksRaw);
  const courseParity = parityFor(normalize(weeksRaw));
  for (const [index, dayMatch] of positions.entries()) {
    const prefix = clean.slice(0, dayMatch.index).split(/[,;、\n]/).at(-1).trim();
    const before = /^(?:(?:\d+(?:-\d+)?周\s*)?(?:每周|单周|双周|奇数周|偶数周)?)$/.test(prefix) ? prefix : '';
    const periodText = clean.slice(dayMatch.index + dayMatch[0].length, positions[index + 1]?.index ?? clean.length);
    const text = periodText.replace(/[,;、\n]\s*(?:\d+(?:-\d+)?周\s*)?(?:每周|单周|双周|奇数周|偶数周)?\s*$/,'');
    const leadingWeeks = before.match(/(\d+(?:-\d+)?)周/);
    const trailingWeeks = text.match(/(\d+(?:-\d+)?)周/);
    const timeText = trailingWeeks ? text.replace(trailingWeeks[0], '') : text;
    const match = timeText.match(/^\s*(?:\((?:单周?|双周?)\)\s*)?\(?\s*(?:第\s*)?(\d{1,2})\s*(?:节\s*)?(?:[-,、]\s*(?:第\s*)?(\d{1,2})\s*(?:节\s*)?)?\)?(?=$|[\s单双(,;、])/);
    if (!match) {
      partial = true;
      continue;
    }
    const start = Number(match[1]);
    const end = Number(match[2] ?? match[1]);
    // Never interpret a clock time such as 09:00 as a class period.
    if (start < 1 || end > PERIODS.length || start > end) {
      partial = true;
      continue;
    }
    const day = DAYS.indexOf(dayMatch[1].replace('天','日')) + 1 || Number(dayMatch[1]);
    const slotWeeks = parseWeeks(trailingWeeks?.[1] ?? leadingWeeks?.[1]);
    const parity = parityFor(before + ' ' + timeText) || courseParity;
    const weeks = slotWeeks && courseWeeks ? slotWeeks.filter(week => courseWeeks.includes(week)) : slotWeeks ?? courseWeeks;
    if (weeks && !weeks.some(week => matchesParity(week, parity))) {
      partial = true;
      continue;
    }
    slots.push({day,start,end,weeks,parity});
    if (/[、,]\s*\d+\s*(?:[-,、]|\d*\s*节)/.test(timeText.slice(match[0].length))) partial = true;
  }
  if (/(?:时间待定|上机待定|时段待定)/.test(clean)) partial = true;
  return {slots,partial:partial || !slots.length};
}

function matchesParity(week, parity) {
  return !parity || (week % 2 ? 1 : 2) === parity;
}

function activeIn(slot, week) {
  return matchesParity(week, slot.parity) && (!slot.weeks || slot.weeks.includes(week));
}

function slotsOverlap(a,b) {
  return a.day === b.day && a.start <= b.end && b.start <= a.end;
}

function overlapFor(first, second, weeks) {
  const overlaps = [];
  for (const a of first.slots) for (const b of second.slots) {
    if (!slotsOverlap(a,b) || !weeks.some(week => activeIn(a,week) && activeIn(b,week))) continue;
    overlaps.push({
      day:a.day,start:Math.max(a.start,b.start),end:Math.min(a.end,b.end),
      possible:!a.weeks || !b.weeks
    });
  }
  return overlaps;
}

const allWeeks = Array.from({length:WEEK_COUNT}, (_,index) => index + 1);

function findConflicts(courses, week) {
  const weeks = week ? [week] : allWeeks;
  const result = [];
  courses.forEach((first,index) => {
    for (const second of courses.slice(index + 1)) {
      const overlaps = overlapFor(first,second,weeks);
      if (overlaps.length) result.push({first,second,overlaps,possible:overlaps.every(slot => slot.possible)});
    }
  });
  return result;
}

const notices = [
  ['高等数学 AC 系列','数学科学学院','周二1–2节；周四3–4节','A 系列习题课另见单列时段。'],
  ['高等数学 B','数学科学学院','周二1–2节；周五3–4节','通知所列时间方案一。'],
  ['高等数学 B','数学科学学院','周二3–4节；周五1–2节','通知所列时间方案二。'],
  ['高等数学 A 习题课','数学科学学院','周三10–11节','习题课单列，具体教学周待核对。'],
  ['高等数学 B 习题课','数学科学学院','周二10–11节','习题课单列，具体教学周待核对。'],
  ['线性代数 ABC 系列','数学科学学院','周一3–4节；周三1–2节；周一10–11节（双周）','包含双周习题课。'],
  ['概率统计 B','数学科学学院','周三3–4节（单周）；周五1–2节','周三为单周。'],
  ['人工智能与算法设计','信息科学技术学院','周二7–9节','上机时间另行安排。'],
  ['人工智能与计算思维','信息科学技术学院','周二5–6节','上机时间另行安排。']
].map(([name,dept,times,note],index) => ({
  id:'notice-' + index,name,dept,times,note,source:'notice',category:'公共基础课'
}));

function makeCourse(raw) {
  const row = {...raw};
  for (const field of ['name','code','section','dept','category','teacher','weeks','times','room','note']) {
    row[field] = String(row[field] ?? '').trim();
  }
  const credits = normalize(row.credits);
  row.credits = credits && /^\d+(?:\.\d+)?$/.test(credits) ? Number(credits) : null;
  const schedule = readTimes(row.times,row.weeks);
  row.slots = schedule.slots;
  row.partial = schedule.partial;
  row.searchable = normalize([row.name,row.teacher,row.code,row.room,row.dept,row.category,row.note].join(' ')).toLowerCase();
  return row;
}

function portalCourses(rows) {
  const occurrences = new Map();
  return rows.map(([deptCode,dept,name,category,credits,section,teacher,weeks,times]) => {
    const key = JSON.stringify([deptCode,name,category,section]);
    const occurrence = (occurrences.get(key) ?? 0) + 1;
    occurrences.set(key,occurrence);
    const id = 'portal:' + key + ':' + occurrence;
    return makeCourse({id,dept,name,category,credits,section,teacher,weeks,times,source:'portal'});
  });
}

const ALIASES = {
  name:['课程名称','课程中文名','课程名','课程','name','coursetitle','coursename'],
  code:['课程编号','课程号','课号','课程代码','课程编码','courseid','coursecode','code'],
  section:['教学班号','教学班','班号','课序号','班次','序号班','section','classnumber'],
  dept:['开课单位','开课院系','开课学院','院系','学院','department'],
  category:['课程类别','课程类型','课程性质','category','coursetype'],
  teacher:['教师','主讲教师','教师姓名','任课教师','授课教师','教师名称','老师','teachers','teacher'],
  weeks:['上课周次','起止周','起止周次','教学周','上课周','授课周次','周次','teachingweeks','weeks'],
  times:['上课时间','上课时间地点','上课时间及地点','上课时间教室','上课安排','授课时间','教学安排','时间','classtime','time'],
  room:['上课地点','上课教室','教室','地点','room'],
  credits:['学分','credits'],
  note:['备注','说明','remarks']
};
const columns = new Map(Object.entries(ALIASES).flatMap(([key,aliases]) => aliases.map(alias => [alias,key])));

function headerName(value) {
  return normalize(value).toLowerCase().replace(/[\s*（）/]/g,'').replace(/（[^）]*）|\([^)]*\)/g,'');
}

function delimitedRows(text, separator) {
  const rows = [];
  let row = [];
  let value = '';
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        value += '"';
        index++;
      } else if (char === '"') quoted = false;
      else value += char;
    } else if (char === '"' && !value.length) quoted = true;
    else if (char === separator) {
      row.push(value);
      value = '';
    } else if (char === '\n') {
      rows.push([...row,value]);
      row = [];
      value = '';
    } else value += char;
  }
  if (quoted) throw new Error('引号没有闭合，请检查 CSV 或重新复制表格。');
  if (row.length || value) rows.push([...row,value]);
  return rows;
}

function findHeader(rows) {
  return rows.findIndex(row => row.filter(cell => columns.has(headerName(cell))).length >= 2 &&
    row.some(cell => columns.get(headerName(cell)) === 'name'));
}

function tableRows(rawHtml) {
  const doc = new DOMParser().parseFromString(rawHtml,'text/html');
  const tables = [...doc.querySelectorAll('table')].map(table => [...table.rows].map(row => [...row.cells].map(cell => {
    // Official tables sometimes put each meeting on a new line in one cell.
    for (const br of cell.querySelectorAll('br')) br.replaceWith(doc.createTextNode('\n'));
    return cell.textContent;
  })));
  const recognized = tables.filter(table => findHeader(table) >= 0);
  if (!recognized.length) return [];
  return recognized.flatMap(table => records(table));
}

function records(rows) {
  const header = findHeader(rows);
  if (header < 0) return [];
  const keys = rows[header].map(cell => columns.get(headerName(cell)));
  return rows.slice(header + 1).flatMap(row => {
    const item = {};
    keys.forEach((key,index) => {
      if (key && !item[key]) item[key] = (row[index] ?? '').trim();
    });
    if (!item.name || columns.get(headerName(item.name)) === 'name' || /^无数据|^暂无/.test(item.name)) return [];
    return [item];
  });
}

function readImport(text, html = '') {
  if (html) {
    const result = tableRows(html);
    if (result.length) return result;
  }
  const cleaned = text.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim();
  if (/<table[\s>]/i.test(cleaned)) return tableRows(cleaned);
  return records(delimitedRows(cleaned, cleaned.includes('\t') ? '\t' : ','));
}

function importedId(row) {
  if (row.code && row.section) return 'course:' + [row.code,row.section].map(normalize).join('|');
  return 'course:' + [row.code,row.name,row.section,row.dept,row.teacher,row.times].map(normalize).join('|');
}

function colorFor(id) {
  let index = 0;
  for (const char of id) index = (index * 31 + char.charCodeAt(0)) % COLORS.length;
  return COLORS[index];
}

if (typeof module !== 'undefined') {
  module.exports = {readTimes,parseWeeks,activeIn,findConflicts,readImport,makeCourse,importedId,notices,portalCourses};
}
if (typeof document !== 'undefined') setupPlanner();

function setupPlanner() {
  const $ = id => document.getElementById(id);
  const create = (tag,className,value) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  };
  let saved = {};
  let canSave = true;
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; }
  catch { canSave = false; }
  const userRows = new Map((Array.isArray(saved.rows) ? saved.rows : []).filter(row => row && row.id).map(row => [row.id,makeCourse(row)]));
  const selected = new Set(Array.isArray(saved.selected) ? saved.selected : []);
  const portal = portalCourses(globalThis.PKU_COURSES ?? []);
  const source = globalThis.PKU_COURSE_SOURCE;
  const table = new Map([...portal,...notices.filter(row => selected.has(row.id)).map(makeCourse)].map(row => [row.id,row]));

  function allCourses() {
    return [...new Map([...table,...userRows]).values()];
  }

  let mode = 'all';
  let limit = 50;
  let detailId = '';
  let editId = '';
  let pastedHtml = '';
  let toastTimer;
  let selectedWeek = 0;
  const gridDays = [];
  const axisItems = [];

  function toast(message) {
    clearTimeout(toastTimer);
    $('toast').textContent = message;
    toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 4400);
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY,JSON.stringify({rows:[...userRows.values()],selected:[...selected]}));
      canSave = true;
    } catch { canSave = false; }
    $('save-status').textContent = canSave ? '排课方案保存在当前浏览器' : '当前浏览器无法保存方案';
  }

  function setupGrid() {
    for (const text of ['节次',...[...DAYS].map(day => '周' + day)]) {
      $('grid').append(create('div','day-head',text));
    }
    const axis = create('div','axis');
    PERIODS.forEach((time,index) => {
      const item = create('div','axis-item');
      item.append(create('span','',index + 1),create('small','',time ?? '时刻待核对'));
      axisItems.push(item);
      axis.append(item);
    });
    $('grid').append(axis);
    for (let day = 1; day <= DAYS.length; day++) {
      const column = create('div',day > 5 ? 'day weekend' : 'day');
      gridDays.push(column);
      $('grid').append(column);
    }
    for (let week = 1; week <= WEEK_COUNT; week++) $('week').add(new Option('第 ' + week + ' 周',week));
  }

  function refreshOptions(element,values,placeholder) {
    const before = element.value;
    element.replaceChildren(new Option(placeholder,''));
    for (const value of [...new Set(values.filter(Boolean))].sort((a,b) => a.localeCompare(b,'zh-CN'))) {
      element.add(new Option(value,value));
    }
    if ([...element.options].some(option => option.value === before)) element.value = before;
  }

  function refreshSources() {
    const count = [...userRows.values()].filter(row => row.source === 'import').length;
    const label = create('a','','北大校内门户');
    label.href = source?.url ?? 'https://portal.pku.edu.cn/publicQuery/#/courseSchedule';
    label.target = '_blank';
    label.rel = 'noopener';
    const sourceDate = source?.asOf?.replaceAll('-','.');
    const subtitle = sourceDate ? ' · ' + sourceDate + ' 快照' : ' · 课程库载入失败';
    $('source-note').replaceChildren(label,document.createTextNode(subtitle + (count ? ' · 本机另导入 ' + count + ' 条' : '')));
    $('source-total').textContent = portal.length.toLocaleString('zh-CN');
    $('source-depts').textContent = source?.departmentCount ?? '—';
  }

  function timeLabel(slot) {
    const range = slot.start === slot.end ? slot.start : slot.start + '–' + slot.end;
    const parity = ['', '单周', '双周'][slot.parity] ?? '';
    return '周' + DAYS[slot.day - 1] + ' ' + range + '节' + (parity ? '（' + parity + '）' : '');
  }

  function renderCatalog() {
    const courses = allCourses();
    const dept = $('dept').value;
    const category = $('category').value;
    const day = Number($('day-filter').value);
    const outsideConflict = $('free-filter').checked;
    const picked = courses.filter(row => selected.has(row.id));
    const query = normalize($('search').value).toLowerCase().split(/\s+/).filter(Boolean);
    const matches = courses.filter(row => {
      if (mode === 'picked' && !selected.has(row.id)) return false;
      if ((dept && row.dept !== dept) || (category && row.category !== category)) return false;
      if (day && !row.slots.some(slot => slot.day === day)) return false;
      if (outsideConflict && !selected.has(row.id) && picked.some(item => overlapFor(row,item,allWeeks).length)) return false;
      return query.every(word => row.searchable.includes(word));
    });
    for (const button of document.querySelectorAll('[data-department]')) {
      button.setAttribute('aria-pressed',String(dept === button.dataset.department));
    }
    $('catalog-count').textContent = matches.length.toLocaleString('zh-CN') + ' 个班次';
    $('picked-count').textContent = selected.size;
    $('all-tab').setAttribute('aria-pressed',mode === 'all');
    $('picked-tab').setAttribute('aria-pressed',mode === 'picked');
    $('course-list').replaceChildren();
    $('more').hidden = matches.length <= limit;
    if (!matches.length) {
      $('course-list').append(create('p','blank',mode === 'picked' && !selected.size ? '还没有加入课程。' : '没有符合条件的课程。'));
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const row of matches.slice(0,limit)) {
      const article = create('article','course');
      const heading = create('h3');
      const title = create('button','course-title',row.name + (row.section ? ' · ' + row.section + ' 班' : ''));
      title.type = 'button';
      title.addEventListener('click',() => openDetails(row));
      heading.append(title);
      if (row.source === 'manual' || row.source === 'notice') heading.append(create('span','tag',row.source === 'notice' ? '排课通知' : '手动'));
      article.append(heading);
      const meta = [row.dept,row.teacher,row.credits === null ? '' : row.credits + ' 学分',row.code].filter(Boolean).join(' · ');
      if (meta) article.append(create('p','',meta));
      const times = row.slots.map(timeLabel).join(' · ');
      const timeText = times || (row.partial ? '时段待核对' : '时间待定');
      article.append(create('p','course-time' + (times ? '' : ' unresolved'),timeText));
      if (row.category && row.source === 'portal') article.append(create('p','course-category',row.category));
      if (row.note && row.source === 'notice') article.append(create('p','',row.note));
      const added = selected.has(row.id);
      const button = create('button','btn add' + (added ? ' active' : ''),added ? '移除' : '加入');
      button.type = 'button';
      button.setAttribute('aria-label',(added ? '移除' : '加入') + row.name + (row.section ? ' ' + row.section + ' 班' : ''));
      button.dataset.course = row.id;
      button.addEventListener('click',() => toggleCourse(row));
      article.append(button);
      fragment.append(article);
    }
    $('course-list').append(fragment);
  }

  function scheduleColumn(column, items, conflictingIds) {
    column.replaceChildren();
    items.sort((a,b) => a.slot.start - b.slot.start || b.slot.end - a.slot.end);
    let cluster = [];
    let lastPeriod = 0;
    for (const item of [...items,null]) {
      if (cluster.length && (!item || item.slot.start > lastPeriod)) {
        const lanes = [];
        for (const entry of cluster) {
          let lane = lanes.findIndex(end => end < entry.slot.start);
          if (lane < 0) lane = lanes.length;
          lanes[lane] = entry.slot.end;
          entry.lane = lane;
        }
        for (const {row,slot,lane} of cluster) {
          const block = create('button','block' + (conflictingIds.has(row.id) ? ' conflicted' : ''));
          block.type = 'button';
          const [fill,edge,fg] = colorFor(row.id);
          block.style.setProperty('--fill',fill);
          block.style.setProperty('--edge',edge);
          block.style.setProperty('--fg',fg);
          block.style.top = 'calc(' + (slot.start - 1) + ' * var(--slot) + 2px)';
          block.style.height = 'calc(' + (slot.end - slot.start + 1) + ' * var(--slot) - 4px)';
          block.style.left = 'calc(' + (100 * lane / lanes.length) + '% + 2px)';
          block.style.width = 'calc(' + (100 / lanes.length) + '% - 4px)';
          block.title = [row.name,timeLabel(slot),row.teacher,row.room].filter(Boolean).join(' · ');
          block.setAttribute('aria-label',block.title);
          block.append(create('strong','',row.name));
          const subtitle = [row.section ? row.section + ' 班' : '',row.room,['','单周','双周'][slot.parity]].filter(Boolean).join(' · ');
          if (subtitle) block.append(create('small','',subtitle));
          block.addEventListener('click',() => openDetails(row));
          column.append(block);
        }
        cluster = [];
        lastPeriod = 0;
      }
      if (item) {
        cluster.push(item);
        lastPeriod = Math.max(lastPeriod,item.slot.end);
      }
    }
  }

  function renderBoard() {
    const picked = allCourses().filter(row => selected.has(row.id));
    const slots = picked.flatMap(row => row.slots.filter(slot => !selectedWeek || activeIn(slot,selectedWeek)).map(slot => ({row,slot})));
    const periodCount = Math.max(STANDARD_PERIOD_COUNT,...slots.map(item => item.slot.end));
    $('grid').style.setProperty('--period-count',periodCount);
    axisItems.forEach((item,index) => { item.hidden = index >= periodCount; });
    const conflicts = findConflicts(picked,selectedWeek);
    const ids = new Set(conflicts.flatMap(item => [item.first.id,item.second.id]));
    gridDays.forEach((column,index) => scheduleColumn(column,slots.filter(item => item.slot.day === index + 1),ids));
    $('board-empty').hidden = slots.length > 0;
    $('board-empty').querySelector('strong').textContent = !picked.length ? '从课程库加入一门课程' : selectedWeek ? '本周没有可绘制的时段' : '已选课程的时间待核对';
    $('board-empty').querySelector('p').textContent = !picked.length ? '一门课有多个时段时，会一起排入课表。' : '点击课程名称可查看原始上课时间。';
    const credits = picked.reduce((sum,row) => sum + (row.credits ?? 0),0);
    const missingCredits = picked.filter(row => row.credits === null).length;
    $('board-stats').textContent = picked.length + ' 门课 · ' + (picked.length && missingCredits === picked.length ? '学分待定' :
      credits + ' 学分' + (missingCredits ? '（另 ' + missingCredits + ' 门待定）' : ''));
    const unparsed = picked.filter(row => row.partial || !row.slots.length).length;
    const confirmed = conflicts.filter(item => !item.possible).length;
    const possible = conflicts.length - confirmed;
    const summary = $('conflict-summary');
    const issues = $('issues');
    const marker = create('span','indicator' + (conflicts.length || unparsed ? ' alert' : ''));
    marker.setAttribute('aria-hidden','true');
    const status = [confirmed ? confirmed + ' 组冲突' : '',possible ? possible + ' 组可能冲突' : ''].filter(Boolean).join(' · ');
    summary.replaceChildren(marker,document.createTextNode(status || (unparsed ? '已识别时段无重叠' : picked.length ? '无时间冲突' : '尚未排课')));
    $('week-note').textContent = selectedWeek && slots.some(item => !item.slot.weeks) ? '本周含周次待核对的时段' : '';
    issues.replaceChildren();
    issues.hidden = !conflicts.length && !unparsed;
    for (const {first,second,overlaps,possible} of conflicts) {
      const times = [...new Set(overlaps.map(timeLabel))];
      issues.append(create('p','',first.name + ' × ' + second.name + ' · ' + times.join('、') +
        (possible ? '（周次待核对）' : '')));
    }
    if (unparsed) issues.append(create('p','subtle',unparsed + ' 门课的部分或全部时段待核对'));
  }

  function render() {
    const courses = allCourses();
    refreshOptions($('dept'),courses.map(row => row.dept),'全部院系');
    refreshOptions($('category'),courses.map(row => row.category),'全部类别');
    refreshSources();
    renderCatalog();
    renderBoard();
  }

  function toggleCourse(row) {
    const adding = !selected.has(row.id);
    if (adding) selected.add(row.id);
    else selected.delete(row.id);
    save();
    render();
    const restored = [...$('course-list').querySelectorAll('button.add')].find(button => button.dataset.course === row.id);
    restored?.focus({preventScroll:true});
    toast(adding ? '已加入 ' + row.name : '已移除 ' + row.name);
  }

  function openDetails(row) {
    detailId = row.id;
    $('detail-title').textContent = row.name;
    const detail = $('detail-content');
    detail.replaceChildren();
    if (row.code || row.section) detail.append(create('p','', [row.code,row.section ? row.section + ' 班' : ''].filter(Boolean).join(' · ')));
    const meta = [row.dept,row.teacher,row.credits === null ? '' : row.credits + ' 学分',row.room].filter(Boolean);
    if (meta.length) detail.append(create('p','',meta.join(' · ')));
    detail.append(create('p','','上课时间　' + (row.slots.length ? row.slots.map(timeLabel).join(' · ') : row.partial ? row.times : '待定')));
    detail.append(create('p','','教学周　' + (row.weeks || '待核对')));
    if (row.category) detail.append(create('p','','课程类别　' + row.category));
    if (row.note) detail.append(create('p','subtle',row.note));
    if (row.partial) detail.append(create('p','form-error','部分或全部时段无法自动排入课表，请核对原文。'));
    $('detail-edit').hidden = row.source === 'notice' || row.source === 'portal';
    $('detail-remove').textContent = selected.has(row.id) ? '移出课表' : '加入课表';
    $('detail-dialog').showModal();
  }

  function showEditor(row) {
    const form = $('custom-form');
    form.reset();
    editId = row?.id ?? '';
    if (row) for (const field of ['name','dept','teacher','credits','weeks','times']) form.elements[field].value = row[field] ?? '';
    $('custom-title').textContent = row ? '修改课程' : '手动加课';
    form.querySelector('button[type=submit]').textContent = row ? '保存修改' : '加入我的课表';
    $('custom-error').textContent = '';
    $('custom-dialog').showModal();
  }

  $('custom-open').addEventListener('click',() => showEditor());
  $('import-open').addEventListener('click',() => {
    $('import-form').reset();
    $('import-error').textContent = '';
    pastedHtml = '';
    $('import-dialog').showModal();
  });
  document.querySelectorAll('dialog .close').forEach(button => button.addEventListener('click',() => button.closest('dialog').close()));
  $('detail-edit').addEventListener('click',() => {
    const row = userRows.get(detailId);
    $('detail-dialog').close();
    if (row) showEditor(row);
  });
  $('detail-remove').addEventListener('click',() => {
    const row = userRows.get(detailId) ?? table.get(detailId);
    $('detail-dialog').close();
    if (row) toggleCourse(row);
  });
  $('custom-form').addEventListener('submit',event => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    if (!form.name.trim()) {
      $('custom-error').textContent = '请填写课程名称。';
      return;
    }
    if (form.weeks.trim() && !parseWeeks(form.weeks)) {
      $('custom-error').textContent = '请将起止周写成 1–16 周或 1,3,5 周，星期单双周可写在上课时间里。';
      return;
    }
    const editing = userRows.get(editId);
    const id = editId || 'manual:' + Date.now() + ':' + Math.random().toString(36).slice(2,8);
    const row = makeCourse({source:'manual',category:'手动添加',...editing,...form,id});
    if (form.times.trim() && row.partial) {
      $('custom-error').textContent = '请将上课时间写成“周一3–4节；周三1–2节（双周）”，也可以留空。';
      return;
    }
    userRows.set(id,row);
    if (!editing) selected.add(id);
    save();
    $('custom-dialog').close();
    render();
    toast(editing ? '已保存修改' : '已加入 ' + row.name);
  });

  $('import-text').addEventListener('input',() => { pastedHtml = ''; });
  $('import-text').addEventListener('paste',event => {
    const html = event.clipboardData?.getData('text/html');
    if (!html || !/<table[\s>]/i.test(html)) return;
    event.preventDefault();
    pastedHtml = html;
    $('import-text').value = event.clipboardData.getData('text/plain') || '已复制网页表格';
  });
  $('import-form').addEventListener('submit',async event => {
    event.preventDefault();
    const file = $('import-file').files[0];
    const submit = event.currentTarget.querySelector('button[type=submit]');
    submit.disabled = true;
    try {
      if (file?.size > 8_000_000) throw new Error('文件超过 8 MB，请按院系分批导入。');
      const fileText = file ? await file.text() : '';
      const records = readImport(file ? fileText : $('import-text').value,file ? '' : pastedHtml);
      if (!records.length) throw new Error('没有识别到课程。请保留表头，至少包含课程名称和上课时间等一列。');
      const imported = new Map(records.map(row => {
        const item = makeCourse({...row,source:'import',id:importedId(row)});
        return [item.id,item];
      }));
      for (const [id,row] of imported) userRows.set(id,row);
      const partial = [...imported.values()].filter(row => row.partial || !row.slots.length).length;
      save();
      $('import-dialog').close();
      mode = 'all';
      limit = 50;
      $('search').value = '';
      $('dept').value = '';
      $('category').value = '';
      render();
      toast('已导入 ' + imported.size + ' 项课程' + (partial ? '，其中 ' + partial + ' 项时段待核对' : ''));
    } catch (error) {
      $('import-error').textContent = error.message;
    } finally { submit.disabled = false; }
  });

  $('template').addEventListener('click',() => {
    const text = '\uFEFF课程名称,课程号,班号,开课院系,课程类别,学分,起止周,上课时间,教师,教室,备注\r\n';
    const url = URL.createObjectURL(new Blob([text],{type:'text/csv;charset=utf-8'}));
    const link = create('a');
    link.href = url;
    link.download = 'pku-course-template.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url),2000);
  });

  for (const id of ['search','dept','category','day-filter','free-filter']) $(id).addEventListener(id === 'search' ? 'input' : 'change',() => {
    limit = 50;
    $('course-list').scrollTop = 0;
    renderCatalog();
  });
  for (const button of document.querySelectorAll('[data-department]')) button.addEventListener('click',() => {
    $('dept').value = $('dept').value === button.dataset.department ? '' : button.dataset.department;
    $('dept').dispatchEvent(new Event('change'));
  });
  for (const current of ['all','picked']) $(current + '-tab').addEventListener('click',() => {
    mode = current;
    limit = 50;
    $('search').value = '';
    $('dept').value = '';
    $('category').value = '';
    $('day-filter').value = '';
    $('free-filter').checked = false;
    $('course-list').scrollTop = 0;
    renderCatalog();
  });
  $('more').addEventListener('click',() => { limit += 50; renderCatalog(); });
  $('week').addEventListener('change',() => { selectedWeek = Number($('week').value); renderBoard(); });
  $('print').addEventListener('click',() => window.print());
  $('save-status').textContent = canSave ? '排课方案保存在当前浏览器' : '当前浏览器无法保存方案';
  for (const [index,day] of [...DAYS].entries()) $('day-filter').add(new Option('周' + day,index + 1));
  setupGrid();
  render();
}
