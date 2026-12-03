'use strict'

// Interactive profile: a branching walk through data.json, with free-form
// questions answered by the same API as the portfolio chatbot.
;(() => {
	const CHAT_API_URL = 'https://portfolio-chatbot-kohl.vercel.app/api/chat'
	// const CHAT_API_URL = 'http://localhost:8000/api/chat'

	const DATA_URL = '../data.json'
	const IMAGE_BASE = '../img/'
	const PORTFOLIO_ORIGIN = 'https://paulrahul.github.io'
	const MAX_DEPTH = 5 // choices allowed in one traversal
	const THINK_MS = 380
	const CARD_TEXT_BUDGET = 300 // characters of answer text per carousel card
	const EASE = 'cubic-bezier(0.22, 0.8, 0.24, 1)'
	const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

	const svg = (d) => `<svg viewBox="0 0 24 24" class="icon" aria-hidden="true">${d}</svg>`
	const ICONS = {
		next: svg('<path d="M9 6l6 6-6 6"/>'),
		prev: svg('<path d="M15 6l-6 6 6 6"/>'),
		back: svg('<path d="M19 12H5M11 6l-6 6 6 6"/>'),
		external: svg('<path d="M7 17L17 7M9 7h8v8"/>'),
		code: svg('<path d="M8 8l-4 4 4 4M16 8l4 4-4 4"/>'),
		enter: svg('<path d="M20 5v7a3 3 0 0 1-3 3H5M9 11l-4 4 4 4"/>'),
		restart: svg('<path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4"/>'),
		flip: svg('<path d="M20 11a8 8 0 0 0-14.5-4.5M4 4v3h3M4 13a8 8 0 0 0 14.5 4.5M20 20v-3h-3"/>'),
		live: svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'),
		doc: svg('<path d="M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6"/>'),
		expand: svg('<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>'),
		close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
		stack: svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'),
		tree: svg('<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="12" r="2"/><path d="M6 7v10M6 12h10"/>'),
	}

	const $ = (sel) => document.querySelector(sel)
	const stage = $('[data-stage]')

	const nodes = new Map()
	const ASK = { ask: true, label: 'Something else?' }
	let current = null
	let renderToken = 0
	let activeCarousel = null
	let pendingStart = null
	let treeOpen = false
	let lightbox = null
	let chatSeq = 0
	const lookup = { projectIndex: new Map(), skillArea: new Map(), career: null }

	/* ---------- small helpers ---------- */

	function h(tag, props = {}, ...children) {
		const el = document.createElement(tag)
		for (const [key, value] of Object.entries(props)) {
			if (value == null || value === false) continue
			if (key === 'class') el.className = value
			else if (key === 'text') el.textContent = value
			else if (key === 'html') el.innerHTML = value
			else if (key.startsWith('on')) el.addEventListener(key.slice(2), value)
			else el.setAttribute(key, value === true ? '' : value)
		}
		for (const child of children.flat(Infinity)) {
			if (child != null && child !== false && child !== 0) el.append(child)
		}
		return el
	}

	const esc = (value) =>
		String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
	const stripTags = (html) => html.replace(/<[^>]+>/g, '')
	const truncate = (text, max) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)
	const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
	const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
	const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
	const asList = (value) => (Array.isArray(value) ? value : value ? [value] : [])

	// "Nov 2020" -> months since year 0; "present" -> now.
	function monthIndex(text) {
		if (/present/i.test(text)) {
			const now = new Date()
			return now.getFullYear() * 12 + now.getMonth()
		}
		const year = Number((String(text).match(/\d{4}/) || [])[0])
		const month = MONTHS.indexOf(String(text).trim().slice(0, 3).toLowerCase())
		return year * 12 + Math.max(0, month)
	}

	function tenureLabel(start, end) {
		const months = Math.max(1, monthIndex(end) - monthIndex(start) + 1)
		const years = Math.floor(months / 12)
		const rest = months % 12
		if (!years) return `${rest} mo`
		return rest ? `${years} yr ${rest} mo` : `${years} yr`
	}

	const isSafeUrl = (url) => /^https?:\/\//i.test(url) || url.startsWith('/') || url.startsWith('#')
	const isPortfolioUrl = (url) => url.startsWith(PORTFOLIO_ORIGIN) || url.startsWith('/') || url.startsWith('#')
	const anchor = (url, label) =>
		isPortfolioUrl(url)
			? `<a href="${url}">${label}</a>`
			: `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`

	// Escapes text and turns bare URLs into short links.
	const linkify = (text) =>
		esc(text).replace(/https?:\/\/[^\s<]+[^\s<.,;:)!?]/g, (url) => anchor(url, url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]))

	const resolveImage = (src) => (/^(https?:)?\/\//.test(src) ? src : IMAGE_BASE + src)

	/* ---------- tree ---------- */

	const add = (node) => {
		nodes.set(node.id, node)
		return node
	}

	function ancestors(id) {
		const chain = []
		let node = nodes.get(id)
		while (node) {
			chain.unshift(node)
			node = node.parent ? nodes.get(node.parent) : null
		}
		return chain
	}

	const depthOf = (id) => ancestors(id).length - 1

	const PROJECT_GROUPS = [
		{ id: 'web', label: 'Web apps', tags: ['web', 'spa'], intro: (n) => `<em>${n}</em> things he built for the web` },
		{ id: 'mobile', label: 'Mobile apps', tags: ['mobile'], intro: (n) => `<em>${n}</em> apps for your pocket` },
		{ id: 'ai', label: 'AI & agents', tags: ['ai', 'agent', 'rag', 'nlp'], intro: (n) => `<em>${n}</em> projects where AI does the heavy lifting` },
		{ id: 'tools', label: 'Tools & extensions', tags: ['tool', 'extension', 'cli'], intro: (n) => `<em>${n}</em> small tools that scratch an itch` },
	]

	function buildTree(data) {
		const projects = Array.isArray(data.projects) ? data.projects : []
		const experience = Array.isArray(data.experience) ? data.experience : []
		const skills = data.skills && typeof data.skills === 'object' ? Object.entries(data.skills) : []
		const patents = data.patents && typeof data.patents === 'object' ? Object.entries(data.patents) : []
		const education = Array.isArray(data.education) ? data.education : []

		projects.forEach((p, i) => lookup.projectIndex.set(p.title, i))
		skills.forEach(([area, info]) => (info.skills || []).forEach((s) => lookup.skillArea.set(s.toLowerCase(), `skills/${slug(area)}`)))
		if (experience.length) {
			lookup.career = {
				start: Math.min(...experience.map((e) => monthIndex(e.start))),
				end: monthIndex('present'),
			}
		}

		add({
			id: 'root',
			kind: 'menu',
			short: 'Start',
			prompt: 'What would you like to know about <em>Rahul</em>?',
			getOptions: () => [
				{ label: 'Take a tour of his projects', target: 'projects' },
				{ label: 'Check out his work history', target: 'work' },
				{ label: 'Browse his skills', target: 'skills' },
				ASK,
			],
		})

		// Projects
		const projectOptions = []
		for (const group of PROJECT_GROUPS) {
			const items = projects.filter((p) => (p.tags || []).some((t) => group.tags.includes(String(t).toLowerCase())))
			if (!items.length) continue
			const id = `projects/${group.id}`
			add({ id, parent: 'projects', kind: 'result', short: group.label, prompt: group.intro(items.length), cards: () => items.map(projectCard) })
			projectOptions.push({ label: group.label, count: items.length, target: id })
		}
		add({
			id: 'projects/all',
			parent: 'projects',
			kind: 'result',
			short: 'Everything',
			prompt: `All <em>${projects.length}</em> projects`,
			cards: () => projects.map(projectCard),
		})
		add({
			id: 'projects',
			parent: 'root',
			kind: 'menu',
			short: 'Projects',
			prompt: 'What kind of project would you like to check out?',
			getOptions: () => [...projectOptions, { label: 'Show me everything', count: projects.length, target: 'projects/all' }, ASK],
		})

		// Work history: one carousel of every role; picking a company starts it there.
		const workCards = () => experience.map(experienceCard)
		const groups = []
		experience.forEach((role, index) => {
			const key = role.company || 'now'
			let group = groups.find((g) => g.key === key)
			if (!group) groups.push((group = { key, start: index, count: 0 }))
			group.count++
		})
		const workOptions = groups.map((group) => {
			const id = `work/${slug(group.key)}`
			const n = group.count
			const isNow = group.key === 'now'
			add({
				id,
				parent: 'work',
				kind: 'result',
				short: isNow ? 'Right now' : group.key,
				prompt: isNow ? `What he's up to <em>right now</em>` : `From <em>${esc(group.key)}</em> onwards`,
				cards: workCards,
				start: group.start,
			})
			return { label: isNow ? "What he's doing now" : group.key, count: n > 1 ? plural(n, 'role') : null, target: id }
		})
		const years = lookup.career ? Math.round((lookup.career.end - lookup.career.start) / 12) : null
		add({
			id: 'work/all',
			parent: 'work',
			kind: 'result',
			short: 'Full timeline',
			prompt: years ? `<em>${years} years</em>, newest first` : 'The whole journey',
			cards: workCards,
		})
		if (patents.length || education.length) {
			add({
				id: 'work/papers',
				parent: 'work',
				kind: 'result',
				short: 'Patents & education',
				prompt: 'Patents & <em>education</em>',
				cards: () => [...patents.map(patentCard), ...education.map(educationCard)],
			})
		}
		add({
			id: 'work',
			parent: 'root',
			kind: 'menu',
			short: 'Work history',
			prompt: 'Which part of his journey?',
			getOptions: () => [
				...workOptions,
				{ label: 'The whole timeline', target: 'work/all' },
				...(nodes.has('work/papers') ? [{ label: 'Patents & education', target: 'work/papers' }] : []),
				ASK,
			],
		})

		// Skills: every area is one card; picking an area starts the carousel there.
		const skillCards = () => skills.map(([name, info]) => skillCard(name, info, projects))
		const skillOptions = skills.map(([name, info], index) => {
			const id = `skills/${slug(name)}`
			add({ id, parent: 'skills', kind: 'result', short: name, prompt: `His toolkit: <em>${esc(name)}</em>`, cards: skillCards, start: index })
			return { label: name, count: (info.skills || []).length, target: id }
		})
		add({ id: 'skills/all', parent: 'skills', kind: 'result', short: 'All areas', prompt: 'His whole <em>toolkit</em>', cards: skillCards })
		add({
			id: 'skills',
			parent: 'root',
			kind: 'menu',
			short: 'Skills',
			prompt: 'Which area of his toolkit?',
			getOptions: () => [...skillOptions, { label: 'All of it', target: 'skills/all' }, ASK],
		})

		for (const node of nodes.values()) {
			if (node.kind === 'result') node.getOptions = () => [ASK]
		}
	}

	const SOURCE_TARGETS = {
		project: { label: 'Browse his projects', target: 'projects' },
		experience: { label: 'See his work history', target: 'work' },
		skills: { label: 'Look at his skills', target: 'skills' },
		patent: { label: 'Patents & education', target: 'work/papers' },
		education: { label: 'Patents & education', target: 'work/papers' },
	}

	function createChat(question, parentId) {
		for (const node of nodes.values()) {
			if (node.kind === 'chat' && node.parent === parentId && node.question === question) return node
		}
		const node = add({
			id: `ask-${++chatSeq}`,
			parent: parentId,
			kind: 'chat',
			question,
			short: truncate(question, 32),
			status: 'idle',
			getOptions() {
				if (node.status !== 'done') return []
				let options = node.followUps.map((q) => ({ label: q, chat: q }))
				if (!options.length) {
					// Older API without follow-ups: offer the matching guided paths.
					const seen = new Set()
					options = (node.sources || [])
						.map((s) => SOURCE_TARGETS[s.kind])
						.filter((o) => o && nodes.has(o.target) && !seen.has(o.target) && seen.add(o.target))
						.slice(0, 3)
				}
				return [...options, ASK]
			},
		})
		return node
	}

	async function fetchAnswer(node) {
		node.status = 'loading'
		try {
			const response = await fetch(CHAT_API_URL, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ question: node.question, followUps: true, blocks: true }),
			})
			const payload = await response.json().catch(() => ({}))
			if (!response.ok) throw new Error(payload.detail || 'The assistant could not answer right now.')
			node.answer = String(payload.answer || '')
			node.followUps = Array.isArray(payload.followUps)
				? payload.followUps.filter((q) => typeof q === 'string' && q.trim()).slice(0, 3)
				: []
			node.sources = Array.isArray(payload.sources) ? payload.sources : []
			node.blocks = Array.isArray(payload.blocks) ? payload.blocks : []
			node.status = 'done'
		} catch (error) {
			node.status = 'error'
			node.error =
				error instanceof TypeError
					? "Couldn't reach the assistant. Check your connection and try again."
					: error.message || 'The assistant could not answer right now.'
		}
	}

	/* ---------- cards ---------- */

	// Jumps to a project's card in the full projects carousel.
	function openProject(title) {
		if (!lookup.projectIndex.has(title)) return
		pendingStart = lookup.projectIndex.get(title)
		if (current === 'projects/all') {
			activeCarousel?.goTo(pendingStart)
			pendingStart = null
		} else go('projects/all')
	}

	// Stack chips link to the skill area that lists them.
	function stackChips(items) {
		if (!items?.length) return null
		return h(
			'div',
			{ class: 'chips' },
			items.map((name) => {
				const target = lookup.skillArea.get(String(name).toLowerCase())
				return target
					? h('button', { class: 'chip', type: 'button', text: name, title: 'See this skill area', onclick: () => go(target) })
					: h('span', { class: 'chip', text: name })
			}),
		)
	}

	const chips = (items) => (items?.length ? h('div', { class: 'chips' }, items.map((t) => h('span', { class: 'chip', text: t }))) : null)

	const flipButton = (label) => h('button', { class: 'flip-btn', type: 'button', 'data-flip': true, html: `${ICONS.flip}<span>${label}</span>` })

	// A card with an optional back face. Links are shown under the carousel, not inside.
	function makeCard({ front, back = null, links = [], className = '' }) {
		const frontFace = h('div', { class: 'card__face card__front' }, front)
		const inner = h('div', { class: 'card__inner' }, frontFace)
		const card = h('article', { class: `card ${className}`.trim() }, inner)
		if (back) {
			const backFace = h('div', { class: 'card__face card__back' }, back)
			backFace.inert = true
			inner.append(backFace)
			card.setFlipped = (flipped) => {
				card.classList.toggle('is-flipped', flipped)
				frontFace.inert = flipped
				backFace.inert = !flipped
			}
		}
		card.links = links.filter((l) => l.url && isSafeUrl(l.url))
		return card
	}

	const body = (...children) => h('div', { class: 'card__body' }, children)
	const foot = (...children) => h('div', { class: 'card__foot' }, children)
	// Highlights sit centred in the space left on a card's back.
	const highlights = (items) =>
		items.length
			? h('div', { class: 'card__center' }, h('ul', { class: 'card__highlights', 'data-fit': true }, items.slice(0, 5).map((t) => h('li', { html: linkify(t) }))))
			: null

	function projectCard(p) {
		const images = asList(p.images).map(resolveImage)
		const badges = [
			p.liveUrl && h('span', { class: 'badge', html: `${ICONS.live}Live` }),
			p.sourceUrl && h('span', { class: 'badge', html: `${ICONS.code}Open source` }),
		]
		const details = asList(p.description)
		return makeCard({
			className: images.length > 0 ? 'card--split' : '',
			front: [
				images.length > 0 &&
					h(
						'div',
						{ class: 'card__media' },
						h('img', { src: images[0], alt: `${p.title} screenshot`, loading: 'lazy', draggable: 'false', onerror: (e) => e.target.parentElement?.remove() }),
						h('button', {
							class: 'media-btn',
							type: 'button',
							'aria-label': `Enlarge ${p.title} screenshot`,
							html: ICONS.expand,
							onclick: () => openLightbox(images, 0, p.title),
						}),
						images.length > 1 &&
							h('button', {
								class: 'media-btn media-btn--stack',
								type: 'button',
								title: `${images.length} screenshots`,
								'aria-label': `View all ${images.length} ${p.title} screenshots`,
								html: ICONS.stack,
								onclick: () => openLightbox(images, 0, p.title),
							}),
					),
				body(
					h('div', { class: 'card__title-row' }, h('h3', { class: 'card__title', text: p.title }), badges),
					h('p', { class: 'card__summary', 'data-fit': true, text: p.summary || p.tagline || '' }),
					stackChips(p.stack),
					foot(h('span'), details.length > 0 && flipButton('Details')),
				),
			],
			back: details.length
				? body(
						h('h3', { class: 'card__title', text: p.title }),
						p.tagline && h('p', { class: 'card__meta', text: p.tagline }),
						highlights(details),
						foot(chips(p.stack), flipButton('Back')),
					)
				: null,
			links: [
				{ url: p.liveUrl, label: 'Visit', icon: ICONS.external },
				{ url: p.sourceUrl, label: 'Source', icon: ICONS.code },
			],
		})
	}

	function careerBar(e) {
		const career = lookup.career
		if (!career) return null
		const span = Math.max(1, career.end - career.start)
		const left = ((monthIndex(e.start) - career.start) / span) * 100
		const width = ((monthIndex(e.end) - monthIndex(e.start) + 1) / span) * 100
		return h(
			'div',
			{ class: 'career' },
			h(
				'div',
				{ class: 'tenure' },
				h('span', { class: 'tenure__pill', text: tenureLabel(e.start, e.end) }),
				h(
					'div',
					{ class: 'timeline', role: 'img', 'aria-label': `${e.start} to ${e.end}` },
					h('span', { class: 'timeline__span', style: `left:${left.toFixed(1)}%;width:${Math.min(width, 100 - left).toFixed(1)}%` }),
				),
			),
			h(
				'div',
				{ class: 'timeline__ends' },
				h('span', { text: e.start }),
				h('span', { text: /present/i.test(e.end) ? 'now' : e.end }),
			),
		)
	}

	function experienceCard(e) {
		const head = h(
			'div',
			{ class: 'card__head' },
			e.logo && h('img', { class: 'card__logo', src: e.logo, alt: '', loading: 'lazy', draggable: 'false', onerror: (ev) => ev.target.remove() }),
			h('div', { class: 'card__titles' }, h('h3', { class: 'card__title', text: e.role }), h('p', { class: 'card__meta', text: [e.company, e.location].filter(Boolean).join(' · ') })),
		)
		const details = asList(e.achievements)
		return makeCard({
			className: 'card--work',
			front: body(
				head,
				careerBar(e),
				h('p', { class: 'card__summary', 'data-fit': true, text: e.summary || e.description || '' }),
				foot(h('span'), details.length > 0 && flipButton('Highlights')),
			),
			back: details.length
				? body(
						h('h3', { class: 'card__title', text: e.role }),
						h('p', { class: 'card__meta', text: [e.company, `${e.start} – ${e.end}`].filter(Boolean).join(' · ') }),
						highlights(details),
						foot(chips((e.tags || []).slice(0, 4)), flipButton('Back')),
					)
				: null,
		})
	}

	const patentCard = ([number, patent]) =>
		makeCard({
			front: body(
				h('span', { class: 'badge', html: `${ICONS.doc}Patent` }),
				h('h3', { class: 'card__title', text: patent.name }),
				h('p', { class: 'card__meta', text: number }),
			),
			links: [{ url: patent.url, label: 'Read the patent', icon: ICONS.external }],
		})

	const educationCard = (ed) =>
		makeCard({
			front: body(
				h('p', { class: 'card__label', text: 'Education' }),
				h('h3', { class: 'card__title', text: ed.title }),
				h('p', { class: 'card__meta', text: [ed.institution, ed.timeline].filter(Boolean).join(' · ') }),
				ed.notes && h('p', { class: 'card__summary', text: ed.notes }),
			),
		})

	function skillCard(name, info, projects) {
		const list = info.skills || []
		const wanted = new Set(list.map((s) => s.toLowerCase()))
		const usedIn = projects.filter((p) => (p.stack || []).some((s) => wanted.has(String(s).toLowerCase())))
		return makeCard({
			className: 'card--skills',
			front: body(
				h('div', { class: 'skills-head' }, h('p', { class: 'card__label', text: plural(list.length, 'skill') }), h('h3', { class: 'card__title', text: name })),
				h('div', { class: 'skills-grid' }, list.map((skill) => h('span', { class: 'skill', text: skill }))),
				usedIn.length > 0 &&
					h(
						'div',
						{ class: 'skills-foot' },
						h('p', { class: 'card__label', text: 'Shows up in' }),
						h(
							'div',
							{ class: 'used-in' },
							usedIn.map((p) =>
								h('a', {
									href: '#projects/all',
									text: p.title,
									onclick: (event) => {
										event.preventDefault()
										openProject(p.title)
									},
								}),
							),
						),
					),
			),
		})
	}

	/* ---------- image lightbox ---------- */

	function openLightbox(images, start, title) {
		let index = start
		const img = h('img', { class: 'lightbox__img', alt: '', draggable: 'false' })
		const counter = h('span', { class: 'lightbox__count' })
		const prev = h('button', { class: 'lightbox__nav lightbox__nav--prev', type: 'button', 'aria-label': 'Previous image', html: ICONS.prev })
		const next = h('button', { class: 'lightbox__nav lightbox__nav--next', type: 'button', 'aria-label': 'Next image', html: ICONS.next })
		const closeBtn = h('button', { class: 'lightbox__close icon-btn', type: 'button', 'aria-label': 'Close', html: ICONS.close })
		const show = (i) => {
			index = (i + images.length) % images.length
			img.src = images[index]
			img.alt = images.length > 1 ? `${title} (${index + 1} of ${images.length})` : title
			counter.textContent = images.length > 1 ? `${index + 1} / ${images.length}` : ''
		}
		const el = h(
			'div',
			{ class: 'lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': `${title} screenshots` },
			h('div', { class: 'lightbox__bar' }, h('span', { class: 'lightbox__title', text: title }), counter, closeBtn),
			h('div', { class: 'lightbox__stage' }, images.length > 1 && prev, img, images.length > 1 && next),
		)
		const close = () => {
			lightbox = null
			el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160 }).finished.then(() => el.remove())
		}
		prev.addEventListener('click', () => show(index - 1))
		next.addEventListener('click', () => show(index + 1))
		closeBtn.addEventListener('click', close)
		el.addEventListener('click', (event) => {
			if (event.target === el || event.target.classList.contains('lightbox__stage')) close()
		})
		show(index)
		document.body.append(el)
		el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 })
		closeBtn.focus()
		lightbox = { close, step: (d) => images.length > 1 && show(index + d) }
	}

	/* ---------- chat answers ---------- */

	function inlineMarkdown(text) {
		return esc(text)
			.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (match, label, url) => (isSafeUrl(url) ? anchor(url, label) : label))
			.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
			.replace(/`([^`]+)`/g, '<code>$1</code>')
	}

	function parseBlocks(markdown) {
		const blocks = []
		let block = null
		for (const raw of markdown.replace(/\r/g, '').split('\n')) {
			const line = raw.trim()
			const bullet = line.match(/^[-*•]\s+(.*)$/)
			const numbered = line.match(/^\d+[.)]\s+(.*)$/)
			if (!line) {
				block = null
			} else if (bullet || numbered) {
				const type = bullet ? 'ul' : 'ol'
				if (!block || block.type !== type) blocks.push((block = { type, items: [] }))
				block.items.push((bullet || numbered)[1])
			} else {
				const text = line.replace(/^#{1,6}\s+(.*)$/, '**$1**')
				if (block?.type === 'p') block.text += ` ${text}`
				else blocks.push((block = { type: 'p', text }))
			}
		}
		return blocks
	}

	const blockSize = (b) => (b.type === 'p' ? b.text.length : b.items.join(' ').length)

	// Splits text into sentence-sized pieces so a long paragraph can span cards.
	const splitSentences = (text) => text.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g)?.map((s) => s.trim()) || [text]

	// Splits an answer into card-sized groups so it reads as a carousel, not a scroll.
	// A lead-in line ending in ":" always shares a card with the list it introduces.
	function chunkBlocks(blocks) {
		const pieces = []
		blocks.forEach((block, index) => {
			const prev = pieces[pieces.length - 1]
			const afterLead = prev?.lead && index > 0 && blocks[index - 1].type === 'p'
			if (block.type === 'p') {
				const parts = []
				if (block.text.length <= CARD_TEXT_BUDGET) {
					parts.push({ type: 'p', text: block.text })
				} else {
					let text = ''
					for (const sentence of splitSentences(block.text)) {
						if (text && text.length + sentence.length > CARD_TEXT_BUDGET) {
							parts.push({ type: 'p', text })
							text = ''
						}
						text = text ? `${text} ${sentence}` : sentence
					}
					if (text) parts.push({ type: 'p', text })
				}
				const last = parts[parts.length - 1]
				const next = blocks[index + 1]
				if (/:$/.test(last.text) && next && next.type !== 'p') last.lead = true
				pieces.push(...parts)
			} else {
				// The first part leaves room for its lead-in, if it has one.
				let room = afterLead ? Math.max(CARD_TEXT_BUDGET - blockSize(prev), 80) : CARD_TEXT_BUDGET
				let part = { type: block.type, items: [] }
				for (const item of block.items) {
					if (part.items.length && blockSize(part) + item.length > room) {
						pieces.push(part)
						part = { type: block.type, items: [] }
						room = CARD_TEXT_BUDGET
					}
					part.items.push(item)
				}
				if (part.items.length) pieces.push(part)
			}
		})

		const groups = []
		let group = []
		let size = 0
		for (let i = 0; i < pieces.length; i++) {
			const unit = pieces[i].lead && pieces[i + 1] ? [pieces[i], pieces[++i]] : [pieces[i]]
			const unitSize = unit.reduce((sum, piece) => sum + blockSize(piece), 0)
			if (group.length && size + unitSize > CARD_TEXT_BUDGET) {
				groups.push(group)
				group = []
				size = 0
			}
			group.push(...unit)
			size += unitSize
		}
		if (group.length) groups.push(group)
		return groups
	}

	const blockHtml = (b) =>
		b.type === 'p' ? `<p>${inlineMarkdown(b.text)}</p>` : `<${b.type}>${b.items.map((i) => `<li>${inlineMarkdown(i)}</li>`).join('')}</${b.type}>`

	function answerCards(answer) {
		const groups = chunkBlocks(parseBlocks(answer))
		if (!groups.length) groups.push([{ type: 'p', text: 'No answer came back. Try rephrasing the question.' }])
		return groups.map((group) => makeCard({ front: body(h('div', { class: 'card__answer', html: group.map(blockHtml).join('') })) }))
	}

	/* ---------- visual blocks for chat answers ---------- */

	const BLOCK_BUDGET = 380
	const isText = (v) => typeof v === 'string' && v.trim() !== ''
	const textList = (v) => (Array.isArray(v) ? v.filter(isText) : [])

	// Projects and companies the answer names, matched to what this page can open.
	function resolveRef(kind, name) {
		const key = String(name).trim().toLowerCase()
		if (kind === 'project') {
			for (const title of lookup.projectIndex.keys()) {
				if (title.toLowerCase() === key) return { label: title, open: () => openProject(title) }
			}
		} else if (kind === 'company') {
			const id = `work/${slug(key)}`
			if (nodes.has(id)) return { label: nodes.get(id).short, open: () => go(id) }
		}
		return null
	}

	// One block → { el, weight }, or null when it is malformed or empty.
	function renderBlock(block) {
		switch (block?.type) {
			case 'status': {
				if (!isText(block.title)) return null
				const tone = ['positive', 'neutral', 'negative'].includes(block.tone) ? block.tone : 'neutral'
				return {
					weight: 90 + (block.text?.length || 0),
					el: h(
						'div',
						{ class: `ablock-status ablock-status--${tone}` },
						h('span', { class: 'ablock-status__dot', 'aria-hidden': 'true' }),
						h('div', {}, h('p', { class: 'ablock-status__title', text: block.title }), isText(block.text) && h('p', { class: 'ablock-status__text', html: inlineMarkdown(block.text) })),
					),
				}
			}
			case 'facts': {
				const items = (Array.isArray(block.items) ? block.items : []).filter((i) => isText(i?.label) && isText(i?.value))
				if (!items.length) return null
				return {
					weight: 30 + items.length * 40,
					el: h('dl', { class: 'ablock-facts' }, items.map((i) => h('div', { class: 'ablock-facts__item' }, h('dt', { text: i.label }), h('dd', { html: inlineMarkdown(i.value) })))),
				}
			}
			case 'chips': {
				const items = textList(block.items)
				if (!items.length) return null
				return {
					weight: 50 + items.join('').length * 1.4,
					el: h('div', { class: 'ablock' }, isText(block.label) && h('p', { class: 'card__label', text: block.label }), h('div', { class: 'chips ablock-chips' }, items.map((t) => h('span', { class: 'chip', text: t })))),
				}
			}
			case 'bullets': {
				const items = textList(block.items)
				if (!items.length) return null
				return {
					weight: items.reduce((sum, t) => sum + t.length + 20, 0),
					el: h('ul', { class: 'ablock-bullets' }, items.map((t) => h('li', { html: inlineMarkdown(t) }))),
				}
			}
			case 'text':
				if (!isText(block.text)) return null
				return { weight: block.text.length, el: h('p', { class: 'ablock-text', html: inlineMarkdown(block.text) }) }
			case 'refs': {
				const refs = textList(block.items).map((name) => resolveRef(block.kind, name)).filter(Boolean)
				if (!refs.length) return null
				return {
					weight: 50 + refs.length * 30,
					el: h(
						'div',
						{ class: 'ablock' },
						h('p', { class: 'card__label', text: block.kind === 'project' ? 'Open the project' : 'See the role' }),
						h('div', { class: 'ablock-refs' }, refs.map((r) => h('button', { class: 'ablock-ref', type: 'button', html: `<span>${esc(r.label)}</span>${ICONS.next}`, onclick: r.open }))),
					),
				}
			}
			default:
				return null
		}
	}

	// Lays rendered blocks out across as few cards as fit; [] means fall back to text.
	function blockCards(blocks) {
		const rendered = blocks.map(renderBlock).filter(Boolean)
		if (!rendered.length) return []
		const groups = []
		let group = []
		let size = 0
		rendered.forEach((block, i) => {
			// A status line stays with the block after it.
			const joined = i > 0 && rendered[i - 1].el.classList.contains('ablock-status') && group.length === 1
			if (group.length && !joined && size + block.weight > BLOCK_BUDGET) {
				groups.push(group)
				group = []
				size = 0
			}
			group.push(block.el)
			size += block.weight
		})
		if (group.length) groups.push(group)
		return groups.map((els) => makeCard({ front: body(h('div', { class: 'ablocks', 'data-fit': '' }, els)) }))
	}

	/* ---------- fitting content into fixed-height cards ---------- */

	// Steps the font of [data-fit] text down until the card body stops overflowing.
	function fitText(cardBody) {
		const text = cardBody.querySelector('[data-fit]')
		if (!text) return
		text.style.fontSize = ''
		const min = text.matches('.card__highlights, .ablocks') ? 12 : 13
		let size = parseFloat(getComputedStyle(text).fontSize)
		while (cardBody.clientHeight && cardBody.scrollHeight > cardBody.clientHeight + 1 && size > min) {
			size -= 0.5
			text.style.fontSize = `${size}px`
		}
	}

	function fitCard(card) {
		card.querySelectorAll('.card__body').forEach(fitText)
	}

	/* ---------- carousel ---------- */

	function createCarousel(cards, start = 0) {
		const track = h('div', { class: 'carousel__track' }, cards)
		const viewport = h('div', { class: 'carousel__viewport' }, track)
		const prev = h('button', { class: 'carousel__nav carousel__nav--prev', type: 'button', 'aria-label': 'Previous card', html: ICONS.prev })
		const next = h('button', { class: 'carousel__nav carousel__nav--next', type: 'button', 'aria-label': 'Next card', html: ICONS.next })
		const root = h('div', { class: `carousel${cards.length === 1 ? ' carousel--single' : ''}`, 'aria-roledescription': 'carousel' }, prev, viewport, next)
		const dots = cards.length > 1 ? cards.map((_, i) => h('button', { class: 'dot', type: 'button', 'aria-label': `Show card ${i + 1} of ${cards.length}`, onclick: () => goTo(i) })) : []
		const links = h('div', { class: 'carousel__links' })
		const bar = h('div', { class: 'carousel__bar' }, dots.length > 0 && h('div', { class: 'carousel__dots' }, dots), links)
		let index = Math.max(0, Math.min(start, cards.length - 1))

		function layout(dragOffset = 0) {
			const card = cards[index]
			if (!card) return
			const offset = viewport.clientWidth / 2 - (card.offsetLeft + card.offsetWidth / 2)
			track.style.transform = `translateX(${offset + dragOffset}px)`
		}

		function goTo(i) {
			const target = Math.max(0, Math.min(cards.length - 1, i))
			if (target !== index) cards[index].setFlipped?.(false)
			index = target
			cards.forEach((card, j) => {
				card.classList.toggle('is-active', j === index)
				card.setAttribute('aria-hidden', String(j !== index))
			})
			dots.forEach((dot, j) => dot.classList.toggle('is-active', j === index))
			prev.disabled = index === 0
			next.disabled = index === cards.length - 1
			links.replaceChildren(
				...cards[index].links.map((l) =>
					h('a', { class: 'card-link', href: l.url, target: '_blank', rel: 'noopener noreferrer', html: `${l.icon}<span>${esc(l.label)}</span>` }),
				),
			)
			layout()
		}

		prev.addEventListener('click', () => goTo(index - 1))
		next.addEventListener('click', () => goTo(index + 1))

		cards.forEach((card, j) =>
			card.addEventListener(
				'click',
				(event) => {
					// A peeking neighbour comes to the centre.
					if (j !== index) {
						event.preventDefault()
						event.stopPropagation()
						goTo(j)
						return
					}
					// The active card flips, unless a link or other control was clicked.
					if (!card.setFlipped) return
					const control = event.target.closest('a, button')
					if (control && !control.hasAttribute('data-flip')) return
					card.setFlipped(!card.classList.contains('is-flipped'))
				},
				true,
			),
		)

		// Swipe / drag.
		let startX = 0
		let dx = 0
		let pointerId = null
		let dragging = false
		let suppressClick = false
		viewport.addEventListener('pointerdown', (event) => {
			if (event.button !== 0 || cards.length < 2) return
			pointerId = event.pointerId
			startX = event.clientX
			dx = 0
			dragging = false
		})
		viewport.addEventListener('pointermove', (event) => {
			if (event.pointerId !== pointerId) return
			dx = event.clientX - startX
			if (!dragging && Math.abs(dx) > 8) {
				dragging = true
				track.classList.add('is-dragging')
				viewport.setPointerCapture(pointerId)
			}
			if (dragging) layout(dx)
		})
		const endDrag = (event) => {
			if (event.pointerId !== pointerId) return
			pointerId = null
			if (!dragging) return
			track.classList.remove('is-dragging')
			suppressClick = true
			setTimeout(() => (suppressClick = false), 0)
			if (Math.abs(dx) > 50) goTo(index + (dx < 0 ? 1 : -1))
			else layout()
			dragging = false
		}
		viewport.addEventListener('pointerup', endDrag)
		viewport.addEventListener('pointercancel', endDrag)
		root.addEventListener(
			'click',
			(event) => {
				if (!suppressClick) return
				suppressClick = false
				event.preventDefault()
				event.stopPropagation()
			},
			true,
		)

		const refit = () => {
			cards.forEach(fitCard)
			layout()
		}
		const resizeObserver = new ResizeObserver(refit)

		return {
			root,
			bar,
			goTo,
			step: (delta) => goTo(index + delta),
			flip: () => cards[index].setFlipped?.(!cards[index].classList.contains('is-flipped')),
			mount() {
				track.classList.add('is-dragging') // no slide-in on first layout
				goTo(index)
				requestAnimationFrame(() => track.classList.remove('is-dragging'))
				resizeObserver.observe(viewport)
				document.fonts?.ready.then(refit)
			},
			destroy: () => resizeObserver.disconnect(),
		}
	}

	/* ---------- options ---------- */

	function activate(option, fromId) {
		if (option.action) return option.action()
		if (option.target) return go(option.target)
		if (option.chat) return go(createChat(option.chat, fromId).id)
	}

	function optionButton(option, onClick) {
		return h(
			'button',
			{ class: 'option', type: 'button', onclick: onClick },
			h('span', { text: option.label }),
			option.count != null && h('span', { class: 'option__count', text: option.count }),
			h('span', { html: option.icon || ICONS.next, class: 'option__icon' }),
		)
	}

	function optionList(node, options, { row = false } = {}) {
		const list = h('ul', { class: `options${row ? ' options--row' : ''}` })
		for (const option of options) {
			list.append(h('li', { 'data-reveal': true }, optionButton(option, () => activate(option, node.id))))
		}
		return list
	}

	// "Something else?" pill; clicking it reveals a dotted blank line to type on.
	function askRow(node) {
		const input = h('input', {
			class: 'ask-line__input',
			type: 'text',
			maxlength: '500',
			placeholder: 'Type your question about Rahul',
			'aria-label': 'Your question about Rahul',
			autocomplete: 'off',
		})
		const send = h('button', { class: 'ask-line__send', type: 'submit', 'aria-label': 'Ask', disabled: true, html: ICONS.enter })
		const form = h(
			'form',
			{
				class: 'ask-line',
				hidden: true,
				onsubmit: (event) => {
					event.preventDefault()
					const question = input.value.trim()
					if (question) go(createChat(question, node.id).id)
				},
			},
			input,
			send,
		)
		const toggle = h('button', { class: 'ask-row__label', type: 'button', 'aria-expanded': 'false', text: ASK.label })
		const hide = () => {
			form.hidden = true
			toggle.setAttribute('aria-expanded', 'false')
			toggle.focus()
		}
		toggle.addEventListener('click', () => {
			if (!form.hidden) return input.focus()
			form.hidden = false
			toggle.setAttribute('aria-expanded', 'true')
			form.animate([{ opacity: 0, clipPath: 'inset(0 100% 0 0)' }, { opacity: 1, clipPath: 'inset(0 0 0 0)' }], { duration: 380, easing: EASE })
			input.focus()
		})
		input.addEventListener('input', () => {
			send.disabled = !input.value.trim()
		})
		input.addEventListener('keydown', (event) => {
			if (event.key === 'Escape' && !input.value) hide()
		})
		return h('div', { class: 'ask-row', 'data-reveal': true }, toggle, form)
	}

	// Options plus the ask row, or a note once the path is as deep as allowed.
	function choices(node, options, { row = false } = {}) {
		const atLimit = depthOf(node.id) >= MAX_DEPTH
		const wrap = h('div', { class: 'view__choices' })
		if (atLimit) {
			wrap.append(h('p', { class: 'view__note', 'data-reveal': true, text: "That's as deep as this path goes. Go back, start over, or jump to another step from the breadcrumbs." }))
			return wrap
		}
		const plain = options.filter((o) => !o.ask)
		if (plain.length) wrap.append(optionList(node, plain, { row }))
		if (options.some((o) => o.ask)) wrap.append(askRow(node))
		wrap.style.display = 'grid'
		wrap.style.gap = row ? '12px' : '16px'
		return wrap
	}

	/* ---------- views ---------- */

	function makeView(node) {
		const dots = h('span', { class: 'agent__dots', 'aria-hidden': 'true', hidden: true }, h('span'), h('span'), h('span'))
		const status = h('span', { class: 'agent__status' })
		const agent = h('div', { class: 'agent' }, dots, status)
		const el = h('section', { class: `view${node.kind === 'menu' ? '' : ' view--result'}` })
		if (node.id !== 'root') {
			el.append(
				h(
					'div',
					{ class: 'view__nav' },
					h('button', { class: 'nav-btn', type: 'button', html: `${ICONS.back}<span>Back</span>`, onclick: () => go(node.parent) }),
					h('button', { class: 'nav-btn', type: 'button', html: `${ICONS.restart}<span>Start over</span>`, onclick: () => go('root') }),
					breadcrumbButton(node),
				),
			)
		}
		const head = h('div', { class: 'view__head' }, agent)
		el.append(head)
		return {
			el,
			head,
			thinking(on, text = '') {
				dots.hidden = !on
				status.textContent = on ? text : ''
				el.setAttribute('aria-busy', String(on))
			},
		}
	}

	function withCarousel(view, cards, start) {
		const carousel = createCarousel(cards, start)
		carousel.root.setAttribute('data-reveal', '')
		carousel.bar.setAttribute('data-reveal', '')
		view.el.append(carousel.root, carousel.bar)
		activeCarousel = carousel
		return carousel
	}

	function reveal(root) {
		root.querySelectorAll('[data-reveal]').forEach((el, i) => {
			el.removeAttribute('data-reveal')
			el.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], {
				duration: 420,
				delay: i * 55,
				easing: EASE,
				fill: 'backwards',
			})
		})
	}

	async function render(node, direction) {
		const token = ++renderToken
		activeCarousel?.destroy()
		activeCarousel = null

		const old = stage.querySelector('.view')
		if (old) {
			old.style.pointerEvents = 'none'
			await old
				.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${direction * -28}px)` }], {
					duration: 180,
					easing: 'ease-in',
					fill: 'forwards',
				})
				.finished.catch(() => {})
		}
		if (token !== renderToken) return

		const view = makeView(node)
		let carousel = null
		if (node.kind === 'chat') {
			view.head.append(h('h1', { class: 'view__prompt view__prompt--question', text: node.question }))
		} else {
			view.head.append(h('h1', { class: 'view__prompt', html: node.prompt, 'data-reveal': true }))
			if (node.kind === 'menu') {
				view.el.append(choices(node, node.getOptions()))
			} else {
				const start = pendingStart ?? node.start ?? 0
				pendingStart = null
				carousel = withCarousel(view, node.cards(), start)
				view.el.append(choices(node, node.getOptions(), { row: true }))
			}
		}

		stage.replaceChildren(view.el)
		view.el.animate([{ opacity: 0, transform: `translateX(${direction * 36}px)` }, { opacity: 1, transform: 'none' }], { duration: 380, easing: EASE })
		carousel?.mount()

		if (node.kind === 'chat') return renderChat(node, view, token)

		// A short "thinking" beat when moving forward makes the exchange feel conversational.
		if (direction >= 0) {
			view.thinking(true)
			await sleep(THINK_MS)
			if (token !== renderToken) return
			view.thinking(false)
		}
		reveal(view.el)
	}

	async function renderChat(node, view, token) {
		if (node.status !== 'done') {
			view.thinking(true, 'Thinking')
			if (node.status !== 'loading') node.pending = fetchAnswer(node)
			await node.pending
			if (token !== renderToken) return
			view.thinking(false)
		}

		let carousel
		if (node.status === 'error') {
			const card = makeCard({ front: body(h('p', { class: 'card__summary', text: node.error })) })
			card.classList.add('card--plain')
			carousel = withCarousel(view, [card], 0)
			const retry = {
				label: 'Try again',
				icon: ICONS.restart,
				action: () => {
					node.status = 'idle'
					render(node, 0)
				},
			}
			view.el.append(choices(node, [retry, ASK], { row: true }))
		} else {
			const visual = node.blocks?.length ? blockCards(node.blocks) : []
			carousel = withCarousel(view, visual.length ? visual : answerCards(node.answer), 0)
			view.el.append(choices(node, node.getOptions(), { row: true }))
		}
		carousel.mount()
		reveal(view.el)
	}

	/* ---------- navigation ---------- */

	function go(id, { push = true } = {}) {
		if (!nodes.has(id)) id = 'root'
		if (id === current) {
			if (treeOpen) closeTree()
			return
		}
		const direction = current == null ? 0 : treeOpen ? 1 : depthOf(id) >= depthOf(current) ? 1 : -1
		current = id
		treeOpen = false
		if (push) history.pushState({ id }, '', id === 'root' ? location.pathname : `#${id}`)
		render(nodes.get(id), direction)
	}

	window.addEventListener('popstate', (event) => {
		const id = event.state?.id || decodeURIComponent(location.hash.slice(1)) || 'root'
		go(id, { push: false })
	})

	/* ---------- breadcrumbs ---------- */

	const stepLabel = (node) => (node.kind === 'chat' ? truncate(node.question, 36) : node.short)

	// Collapsed: the path as a button beside Back / Start over.
	function breadcrumbButton(node) {
		const steps = ancestors(node.id).slice(1)
		const shown = steps.length > 2 ? steps.slice(-2) : steps
		const sep = '<span class="crumbs__sep">›</span>'
		const path =
			(steps.length > 2 ? `…${sep}` : '') + shown.map((n) => esc(n.kind === 'chat' ? truncate(n.question, 22) : n.short)).join(sep)
		return h('button', {
			class: 'crumbs',
			type: 'button',
			'aria-label': `Breadcrumbs: ${steps.map(stepLabel).join(', ')}. Open the full tree.`,
			html: `${ICONS.tree}<span class="crumbs__text">${path}</span>`,
			onclick: openTree,
		})
	}

	// Expanded: the tree takes over the main section, one level per choice,
	// with the chosen step on the left and its alternatives bracketed beside it.
	function treeView() {
		const chain = ancestors(current)
		const steps = chain.slice(1)
		const parts = [h('button', { class: 'tree__node tree__node--root', type: 'button', text: 'Start', onclick: () => go('root') })]
		steps.forEach((node, i) => {
			const parent = chain[i]
			const isLast = i === steps.length - 1
			const isChosen = (o) => o.target === node.id || (o.chat && o.chat === node.question)
			const siblings = parent.getOptions().filter((o) => !o.ask && !o.action)
			if (!siblings.some(isChosen)) siblings.push({ chosen: true })

			// All options in their original order; the chosen one stands out.
			const level = h('div', { class: 'tree__level' })
			siblings.forEach((o, j) => {
				if (j) level.append(h('span', { class: 'tree__alt-sep', 'aria-hidden': 'true' }))
				if (o.chosen || isChosen(o)) {
					level.append(
						h('button', {
							class: `tree__node tree__node--chosen${isLast ? ' tree__node--current' : ''}`,
							type: 'button',
							text: stepLabel(node),
							title: stepLabel(node),
							'aria-current': isLast ? 'step' : null,
							onclick: () => go(node.id),
						}),
					)
				} else {
					level.append(h('button', { class: 'tree__alt', type: 'button', text: truncate(o.label, 34), title: o.label, onclick: () => activate(o, parent.id) }))
				}
			})
			parts.push(h('div', { class: 'tree__down', 'aria-hidden': 'true' }), level)
		})

		const tree = h('div', { class: 'tree' }, parts)

		return h(
			'section',
			{ class: 'view view--tree', 'aria-label': 'Breadcrumbs' },
			h(
				'div',
				{ class: 'view__nav' },
				h('button', { class: 'nav-btn', type: 'button', html: ICONS.close, 'aria-label': 'Close breadcrumbs', title: 'Close', onclick: closeTree }),
			),
			h('h1', { class: 'view__prompt', html: 'Your <em>path</em> so far' }),
			tree,
		)
	}

	// Elbow arrow from each chosen step down to the next one, wherever it sits in its row.
	function drawTreeLinks(tree) {
		const box = tree.getBoundingClientRect()
		const centre = (el) => {
			const r = el.getBoundingClientRect()
			return Math.round(r.left + r.width / 2 - box.left)
		}
		tree.querySelectorAll('.tree__down').forEach((down) => {
			const from = down.previousElementSibling
			const prev = from.matches('.tree__node') ? from : from.querySelector('.tree__node--chosen')
			const next = down.nextElementSibling.querySelector('.tree__node--chosen')
			if (!prev || !next) return
			const a = centre(prev)
			const b = centre(next)
			const height = down.offsetHeight
			const mid = Math.round(height / 2)
			down.innerHTML = `<svg width="100%" height="${height}"><path d="M${a} 0V${mid}H${b}V${height - 1}M${b - 5} ${height - 7}L${b} ${height - 1}L${b + 5} ${height - 7}"/></svg>`
		})
	}

	async function swapView(next, direction) {
		const token = ++renderToken
		const old = stage.querySelector('.view')
		if (old) {
			old.style.pointerEvents = 'none'
			await old
				.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateY(${direction * -16}px)` }], { duration: 180, easing: 'ease-in', fill: 'forwards' })
				.finished.catch(() => {})
		}
		if (token !== renderToken) return
		stage.replaceChildren(next)
		const enter = next.animate([{ opacity: 0, transform: `translateY(${direction * 24}px)` }, { opacity: 1, transform: 'none' }], { duration: 380, easing: EASE })
		const tree = next.querySelector('.tree')
		if (tree) {
			// Draw the arrows once the tree is on the page and has stopped moving.
			await enter.finished.catch(() => {})
			if (!tree.isConnected) return
			const observer = new ResizeObserver(() => (tree.isConnected ? drawTreeLinks(tree) : observer.disconnect()))
			observer.observe(tree)
		}
	}

	function openTree() {
		if (treeOpen) return
		treeOpen = true
		activeCarousel?.destroy()
		activeCarousel = null
		swapView(treeView(), 1).then(() => stage.querySelector('.tree__node--current')?.focus({ preventScroll: true }))
	}

	function closeTree() {
		if (!treeOpen) return
		treeOpen = false
		render(nodes.get(current), -1)
	}

	/* ---------- keyboard & theme ---------- */

	document.addEventListener('keydown', (event) => {
		if (lightbox) {
			if (event.key === 'Escape') lightbox.close()
			if (event.key === 'ArrowRight') lightbox.step(1)
			if (event.key === 'ArrowLeft') lightbox.step(-1)
			return
		}
		if (event.key === 'Escape' && treeOpen) return closeTree()
		if (event.target.closest('input, textarea') || treeOpen) return
		if (event.key === 'ArrowRight') activeCarousel?.step(1)
		if (event.key === 'ArrowLeft') activeCarousel?.step(-1)
	})

	$('[data-theme-toggle]').addEventListener('click', () => {
		const dark = document.documentElement.dataset.theme !== 'dark'
		if (dark) document.documentElement.dataset.theme = 'dark'
		else delete document.documentElement.dataset.theme
		try {
			// Same keys as the main profile, so the choice carries over both ways.
			localStorage.setItem('portfolio-theme', dark ? 'dark' : 'theme-ocean-sand')
			localStorage.setItem('portfolio-btn-theme', dark ? 'fa-sun' : 'fa-moon')
		} catch (_) {}
	})

	/* ---------- start ---------- */

	fetch(DATA_URL)
		.then((response) => {
			if (!response.ok) throw new Error(`Could not load profile data (${response.status}).`)
			return response.json()
		})
		.then((data) => {
			buildTree(data)
			const id = decodeURIComponent(location.hash.slice(1))
			const start = nodes.has(id) ? id : 'root'
			history.replaceState({ id: start }, '', start === 'root' ? location.pathname : `#${start}`)
			go(start, { push: false })
		})
		.catch((error) => {
			stage.replaceChildren(
				h(
					'section',
					{ class: 'view' },
					h('h1', { class: 'view__prompt', text: 'Something went wrong loading the profile.' }),
					h('p', { class: 'view__sub', text: error.message }),
					h('a', { class: 'option', href: '../' }, 'Go to the full profile'),
				),
			)
		})
})()
