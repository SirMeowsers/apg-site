(() => {
  const id = (name) => document.getElementById(name);
  const uuidPattern = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;

  function element(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value) node.textContent = value;
    return node;
  }

  function photoLink(photo, job, index) {
    const link = element('a', 'repair-photo');
    link.href = photo.src || '/api/photos/' + encodeURIComponent(photo.id);
    const img = element('img');
    img.src = link.href;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.alt = photo.alt || (job.vehicle || job.title) + ' repair photo ' + (index + 1);
    link.append(img);
    return link;
  }

  function photoGallery(photos, job) {
    if (photos.length === 1) return photoLink(photos[0], job, 0);
    const gallery = element('section', 'repair-slideshow');
    gallery.setAttribute('aria-label', (job.vehicle || job.title) + ' photos');
    gallery.setAttribute('aria-roledescription', 'carousel');
    const frame = element('div', 'repair-slide-frame');
    const controls = element('div', 'repair-slide-controls');
    const prev = element('button', '', 'Previous'), next = element('button', '', 'Next');
    prev.type = next.type = 'button';
    prev.setAttribute('aria-label', 'Previous photo'); next.setAttribute('aria-label', 'Next photo');
    const status = element('span'); status.setAttribute('aria-live', 'polite'); status.setAttribute('aria-atomic', 'true');
    let active = 0, start = null, swiped = false;
    function show(index) {
      active = (index + photos.length) % photos.length;
      frame.replaceChildren(photoLink(photos[active], job, active));
      status.textContent = 'Photo ' + (active + 1) + ' of ' + photos.length;
    }
    prev.onclick = () => show(active - 1); next.onclick = () => show(active + 1);
    gallery.tabIndex = 0;
    gallery.onkeydown = event => {
      const offsets = {ArrowLeft:-1,ArrowRight:1};
      if (event.key in offsets) { event.preventDefault(); show(active + offsets[event.key]); }
      if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); show(event.key === 'Home' ? 0 : photos.length - 1); }
    };
    frame.onpointerdown = event => { swiped = false; start = event.isPrimary ? {x:event.clientX,y:event.clientY} : null; };
    frame.onpointerup = event => {
      if (!start) return;
      const dx=event.clientX-start.x,dy=event.clientY-start.y; start=null;
      if (Math.abs(dx)>50 && Math.abs(dx)>Math.abs(dy)*1.5) { swiped=true; show(active+(dx<0?1:-1)); }
    };
    frame.onpointercancel = () => { start=null; };
    frame.onclick = event => { if(swiped) { event.preventDefault(); swiped=false; } };
    controls.append(prev,status,next); gallery.append(frame,controls); show(0);
    return gallery;
  }

  function repairCard(job, compact) {
    const article = element('article', 'repair-card');
    article.id = (compact ? 'recent-' : 'job-') + job.id;
    const photos = (Array.isArray(job.photos) ? job.photos : []).filter((photo) => uuidPattern.test(photo.id));
    if (photos.length) article.append(photoGallery(photos.slice(0,10), job));

    const content = element('div', 'repair-copy');
    if (job.vehicle) content.append(element('p', 'repair-vehicle', job.vehicle));
    const title = element(compact ? 'h3' : 'h2', 'repair-title');
    if (compact) {
      const link = element('a', '', job.title);
      link.href = '/work.html#job-' + job.id;
      title.append(link);
    } else {
      title.textContent = job.title;
    }
    content.append(title);
    if (compact) {
      const summary = job.complaint || job.finding || job.work_done || job.description || '';
      const words = summary.trim().split(/\s+/).slice(0, 28).join(' ');
      if (words) content.append(element('p', 'repair-excerpt', words + (words.length < summary.trim().replace(/\s+/g, ' ').length ? '…' : '')));
    } else {
      const details = element('dl', 'repair-details');
      for (const [label, value] of [
        ['What the owner noticed', job.complaint],
        ['What we found', job.finding],
        ['What we did', job.work_done || job.description],
      ]) {
        if (value) details.append(element('dt', '', label), element('dd', '', value));
      }
      if (details.children.length) content.append(details);


    }
    const inquire = element('a', 'repair-inquire', 'My car does this too');
    inquire.href = '/?job=' + encodeURIComponent(job.id) + '#contact';
    content.append(inquire);
    article.append(content);
    return article;
  }

  async function loadWork(gallery, recent) {
    const message = id('work-message');
    try {
      const response = await fetch('/api/jobs', {cache:'no-store'});
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (result.unavailable || !Array.isArray(result.jobs)) throw new Error();
      const jobs = result.jobs.filter((job) => uuidPattern.test(job.id));
      if (gallery) {
        gallery.replaceChildren(...jobs.map((job) => repairCard(job, false)));
        message.hidden = jobs.length > 0;
        if (!jobs.length) message.textContent = 'The Arturos haven’t posted a repair here yet.';
        const target = location.hash.match(/^#job-([a-f\d-]{36})$/i);
        if (target) id('job-' + target[1])?.scrollIntoView({block:'start'});
      }
      if (recent && jobs.length) {
        recent.replaceChildren(...jobs.slice(0, 3).map((job) => repairCard(job, true)));
        id('recent-work').hidden = false;
      }
    } catch {
      if (message) {
        message.hidden = false;
        message.textContent = 'Repair stories couldn’t load. Refresh to try again.';
      }
    }
  }

  function renderWorkload(svg, status, date) {
    const needle = svg.querySelector('[data-workload-needle]');
    const reading = svg.querySelector('[data-workload-reading]');
    const note = svg.querySelector('[data-workload-note]');
    const valid = value => Number.isInteger(value) && value >= 0 && value <= 6;
    const current = valid(status?.value);
    const value = current ? status.value : status?.lastReportedValue;
    if (!date || !valid(value) || !needle || !reading || !note) return false;
    const angle = Math.PI * (1 - value / 6);
    needle.setAttribute('d', 'M160 170 L' + (160 + 74 * Math.cos(angle)) + ' ' + (170 - 74 * Math.sin(angle)));
    needle.removeAttribute('display');
    needle.setAttribute('stroke', current ? '#ff6a1a' : '#e5ca62');
    reading.textContent = current ? (value === 0 ? 'Ready for work' : value === 6 ? 'Booked up' : 'Workload ' + value + ' / 6') : 'Last reported: ' + value + ' / 6';
    note.textContent = current ? 'CURRENT SHOP UPDATE' : 'MAY HAVE CHANGED';
    svg.setAttribute('aria-label', (current ? 'Current shop workload: ' : 'Last reported shop workload: ') + value + ' out of 6.' + (current ? '' : ' This may have changed. Ask the shop about availability.'));
    return true;
  }

  async function loadStatus(svg) {
    try {
      const response = await fetch('/api/status', {cache:'no-store'});
      if (!response.ok) return;
      const status = await response.json();
      if (!status || typeof status !== 'object') return;
      const updated = id('shop-updated'), parsed = typeof status.updatedAt === 'string' ? new Date(status.updatedAt) : null;
      const date = parsed && Number.isFinite(parsed.getTime()) ? parsed : null;
      const displayed = renderWorkload(svg, status, date);
      if (updated && displayed) {
        const clock = new Intl.DateTimeFormat('en-US', {
          timeZone:'America/Los_Angeles',month:'short',day:'numeric',year:'numeric',
          hour:'numeric',minute:'2-digit',timeZoneName:'short',
        });
        updated.dateTime = date.toISOString();
        updated.textContent = 'Last shop update ' + clock.format(date);
        updated.hidden = false;
      }
      const details = id('visit-details');
      if (!details) return;
      const policies = {welcome:'Walk-ins welcome',appointment:'By appointment',call_ahead:'Contact the shop before visiting'};
      for (const [label, value] of [['Shop hours', status.hours],['Visits', policies[status.walkIns]]]) {
        if (typeof value === 'string' && value.trim()) details.append(element('dt', '', label), element('dd', '', value.trim()));
      }
      details.hidden = !details.children.length;
    } catch {
      // The opening inquiry remains available even when the status feed is offline.
    }
  }

  for (const container of document.querySelectorAll('[data-photo-gallery]')) {
    const photos = Array.from(container.querySelectorAll('img')).map(img => ({src:img.getAttribute('src'),alt:img.alt}))
      .filter(photo => /^(?:\/assets\/[a-z0-9-]+\.(?:jpg|jpeg|png)|\/api\/section-photos\/[a-f0-9-]{36})$/.test(photo.src)).slice(0,10);
    if (photos.length > 1) container.replaceChildren(photoGallery(photos,{title:container.getAttribute('aria-label') || 'Shop photos'}));
  }
  const gallery = id('work-gallery'), recent = id('recent-jobs');
  if (gallery || recent) loadWork(gallery, recent);
  const dial = document.querySelector('.busy-meter svg');
  if (dial) loadStatus(dial);
})();
