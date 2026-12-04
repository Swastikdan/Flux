import {
  backdrops,
  cast as artworkCast,
  episodeMeta,
  logos,
  stills,
  trailers,
  type ArtworkCast,
} from './tmdb-artwork'

export type MediaKind = 'movie' | 'series'

export type SeasonInfo = { number: number; episodes: number; year: number }

export type Title = {
  id: string
  tmdbId: number
  kind: MediaKind
  name: string
  year: number
  rating: number
  certification: string
  runtime: number
  genres: string[]
  overview: string
  posterPath: string
  director: string
  cast: string[]
  country: string
  seasons?: SeasonInfo[]
  addedAt: number
  collectionIds: string[]
  /** Online catalog entries carry their own artwork and detail state. */
  source?: 'local' | 'online' | 'server'
  /** Absolute local file path when a scanned library supplies one. */
  filePath?: string
  /** Flux Server identity for titles streamed from a paired server. */
  server?: {
    publicId: string
    itemId: number
    fileId: number | null
    playFileId: number | null
    parentId: number | null
  }
  /** Progress reported by Flux Server for a server-backed title. */
  serverWatch?: { position: number; duration: number; played: boolean }
  backdropPath?: string
  logoPath?: string
  trailer?: string
  releaseDate?: string
  onlineEpisodes?: Record<number, Episode[]>
  onlineSeasonsLoaded?: number[]
}

export type Collection = {
  id: string
  name: string
  overview: string
  titleIds: string[]
}

const movie = (
  id: string,
  tmdbId: number,
  name: string,
  year: number,
  rating: number,
  certification: string,
  runtime: number,
  genres: string[],
  overview: string,
  posterPath: string,
  director: string,
  cast: string[],
  country: string,
  addedAt: number,
  collectionIds: string[] = [],
): Title => ({
  id, tmdbId, kind: 'movie', name, year, rating, certification, runtime, genres,
  overview, posterPath, director, cast, country, addedAt, collectionIds,
})

const series = (
  id: string,
  tmdbId: number,
  name: string,
  year: number,
  rating: number,
  certification: string,
  runtime: number,
  genres: string[],
  overview: string,
  posterPath: string,
  creator: string,
  cast: string[],
  country: string,
  seasons: SeasonInfo[],
  addedAt: number,
  collectionIds: string[] = [],
): Title => ({
  id, tmdbId, kind: 'series', name, year, rating, certification, runtime, genres,
  overview, posterPath, director: creator, cast, country, seasons, addedAt, collectionIds,
})

export const catalog: Title[] = [
  movie('dune-part-two', 693134, 'Dune: Part Two', 2024, 8.5, 'PG-13', 166,
    ['Science Fiction', 'Adventure'],
    'Paul Atreides unites with Chani and the Fremen while seeking revenge against the conspirators who destroyed his family, torn between love and the fate of the universe.',
    '/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg', 'Denis Villeneuve',
    ['Timothée Chalamet', 'Zendaya', 'Rebecca Ferguson', 'Austin Butler'], 'United States', 1709593200, ['dune', 'villeneuve']),
  movie('oppenheimer', 872585, 'Oppenheimer', 2023, 8.3, 'R', 181,
    ['Drama', 'History', 'Thriller'],
    'The story of J. Robert Oppenheimer, the physicist who led the Manhattan Project and then lived with what it unleashed on the world.',
    '/8Gxv8gSFCU0XGDykEGv7zR1n2ua.jpg', 'Christopher Nolan',
    ['Cillian Murphy', 'Emily Blunt', 'Robert Downey Jr.', 'Matt Damon'], 'United States', 1689555600, ['historical']),
  movie('interstellar', 157336, 'Interstellar', 2014, 8.7, 'PG-13', 169,
    ['Science Fiction', 'Drama', 'Adventure'],
    'With Earth failing, a former pilot joins a mission through a wormhole to find a new home for humanity, while time itself becomes the enemy.',
    '/gEU2QniE6E77NI6lCU6MxlNBvIx.jpg', 'Christopher Nolan',
    ['Matthew McConaughey', 'Anne Hathaway', 'Jessica Chastain'], 'United States', 1412553600, ['mind-benders']),
  movie('the-batman', 414906, 'The Batman', 2022, 7.8, 'PG-13', 176,
    ['Action', 'Crime', 'Mystery'],
    'In his second year as the Batman, Bruce Wayne follows a serial killer through Gotham and uncovers a conspiracy that reaches the city’s oldest families.',
    '/74xTEgt7R36Fpooo50r9T25onhq.jpg', 'Matt Reeves',
    ['Robert Pattinson', 'Zoë Kravitz', 'Paul Dano', 'Colin Farrell'], 'United States', 1645401600, ['gotham']),
  movie('everything-everywhere', 545611, 'Everything Everywhere All at Once', 2022, 7.9, 'R', 139,
    ['Action', 'Adventure', 'Science Fiction'],
    'A laundromat owner is swept into a multiversal war where only she can save existence, and every version of her life holds a different answer.',
    '/w3LxiVYdWWRvEVdn5RYq6jIqkb1.jpg', 'Daniel Kwan, Daniel Scheinert',
    ['Michelle Yeoh', 'Ke Huy Quan', 'Stephanie Hsu', 'Jamie Lee Curtis'], 'United States', 1649126400, ['mind-benders']),
  movie('across-the-spider-verse', 569094, 'Spider-Man: Across the Spider-Verse', 2023, 8.4, 'PG', 140,
    ['Animation', 'Action', 'Adventure'],
    'Miles Morales is pulled across the multiverse and clashes with a team of Spider-People over the rules that hold every story together.',
    '/8Vt6mWEReuy4Of61Lnj5Xj704m8.jpg', 'Joaquim Dos Santos, Kemp Powers, Justin K. Thompson',
    ['Shameik Moore', 'Hailee Steinfeld', 'Oscar Isaac'], 'United States', 1685481600, ['spider-verse']),
  movie('the-godfather', 238, 'The Godfather', 1972, 8.7, 'R', 175,
    ['Crime', 'Drama'],
    'The aging patriarch of an organized crime dynasty transfers control to his reluctant youngest son, whose transformation changes the family forever.',
    '/3bhkrj58Vtu7enYsRolD1fZdja1.jpg', 'Francis Ford Coppola',
    ['Marlon Brando', 'Al Pacino', 'James Caan', 'Robert Duvall'], 'United States', 1619481600, ['godfather']),
  movie('parasite', 496243, 'Parasite', 2019, 8.5, 'R', 133,
    ['Thriller', 'Drama'],
    'A poor family schemes its way into the household of a wealthy one, until an unexpected discovery turns the arrangement into a nightmare.',
    '/7IiTTgloJzvGI1TAYymCfbfl3vT.jpg', 'Bong Joon-ho',
    ['Song Kang-ho', 'Lee Sun-kyun', 'Cho Yeo-jeong', 'Choi Woo-shik'], 'South Korea', 1601510400, ['modern-classics']),
  movie('whiplash', 244786, 'Whiplash', 2014, 8.5, 'R', 106,
    ['Drama', 'Music'],
    'A young jazz drummer chases greatness under a conductor whose methods push ambition into obsession.',
    '/7fn624j5lj3xTme2SgiLCeuedmO.jpg', 'Damien Chazelle',
    ['Miles Teller', 'J.K. Simmons', 'Paul Reiser'], 'United States', 1619481600, ['modern-classics']),
  movie('mad-max-fury-road', 76341, 'Mad Max: Fury Road', 2015, 8.1, 'R', 120,
    ['Action', 'Adventure', 'Science Fiction'],
    'In a desert wasteland, Max joins Furiosa and a band of rebels fleeing a warlord across a road that never stops moving.',
    '/hA2ple9q4qnwxp3hKVNhroipsir.jpg', 'George Miller',
    ['Tom Hardy', 'Charlize Theron', 'Nicholas Hoult'], 'Australia', 1601510400, ['mad-max']),
  movie('blade-runner-2049', 335984, 'Blade Runner 2049', 2017, 8.0, 'R', 164,
    ['Science Fiction', 'Drama', 'Thriller'],
    'A young blade runner uncovers a secret buried long ago and searches for the man who might explain what it means to be human.',
    '/gajva2L0rPYkEWjzgFlBXCAVBE5.jpg', 'Denis Villeneuve',
    ['Ryan Gosling', 'Harrison Ford', 'Ana de Armas'], 'United States', 1651276800, ['villeneuve', 'mind-benders']),
  movie('poor-things', 792307, 'Poor Things', 2023, 7.8, 'R', 141,
    ['Comedy', 'Drama', 'Romance'],
    'Brought back to life by an unorthodox scientist, Bella Baxter sets out on a wild journey of discovery across a world that keeps trying to contain her.',
    '/kCGlIMHnOm8JPXq3rXM6c5wMxcT.jpg', 'Yorgos Lanthimos',
    ['Emma Stone', 'Mark Ruffalo', 'Willem Dafoe'], 'United Kingdom', 1703116800, ['modern-classics']),
  movie('past-lives', 666277, 'Past Lives', 2023, 7.8, 'PG-13', 105,
    ['Romance', 'Drama'],
    'Two childhood friends separated by emigration reunite years later in New York, where the lives they imagined meet the lives they chose.',
    '/k3waqVXSnvCZWfJYNtdamTgTtTA.jpg', 'Celine Song',
    ['Greta Lee', 'Teo Yoo', 'John Magaro'], 'United States', 1688083200, ['modern-classics']),
  movie('furiosa', 786892, 'Furiosa: A Mad Max Saga', 2024, 7.6, 'R', 148,
    ['Action', 'Adventure', 'Science Fiction'],
    'Taken from her home, Furiosa must survive rival warlords and a long road back to the only place she can call her own.',
    '/iADOJ8Zymht2JPMoy3R7xceZprc.jpg', 'George Miller',
    ['Anya Taylor-Joy', 'Chris Hemsworth', 'Tom Burke'], 'Australia', 1717027200, ['mad-max']),
  movie('social-network', 37799, 'The Social Network', 2010, 7.8, 'PG-13', 120,
    ['Drama', 'History'],
    'The founding of Facebook becomes a story about friendship, ambition and the cost of being the smartest person in the room.',
    '/n0ybibhJtQ5icDqTp8eRytcIHJx.jpg', 'David Fincher',
    ['Jesse Eisenberg', 'Andrew Garfield', 'Justin Timberlake'], 'United States', 1619481600, ['modern-classics']),
  movie('arrival', 329865, 'Arrival', 2016, 7.9, 'PG-13', 116,
    ['Science Fiction', 'Drama', 'Mystery'],
    'A linguist is recruited to communicate with visitors whose language may rewrite how humans experience time.',
    '/x2FJsf1ElAgr63Y3PNPtJrcmpoe.jpg', 'Denis Villeneuve',
    ['Amy Adams', 'Jeremy Renner', 'Forest Whitaker'], 'United States', 1642291200, ['villeneuve', 'mind-benders']),
  movie('inception', 27205, 'Inception', 2010, 8.4, 'PG-13', 148,
    ['Science Fiction', 'Action', 'Adventure'],
    'A specialist in stealing ideas is offered one last job: plant an idea in a mind that can tell the difference between dream and memory.',
    '/9gk7adHYeDvHkCSEqAvQNLV5Uge.jpg', 'Christopher Nolan',
    ['Leonardo DiCaprio', 'Joseph Gordon-Levitt', 'Elliot Page'], 'United States', 1619481600, ['mind-benders']),
  movie('grand-budapest', 120467, 'The Grand Budapest Hotel', 2014, 8.0, 'R', 99,
    ['Comedy', 'Adventure', 'Drama'],
    'A legendary concierge and his lobby boy protect a priceless painting while an empire quietly disappears around them.',
    '/eWdyYQreja6JGCzqHWXpWHDrrPo.jpg', 'Wes Anderson',
    ['Ralph Fiennes', 'Tony Revolori', 'Saoirse Ronan'], 'United States', 1619481600, ['comfort']),
  movie('la-la-land', 313369, 'La La Land', 2016, 8.0, 'PG-13', 128,
    ['Romance', 'Music', 'Drama'],
    'A jazz pianist and an aspiring actress fall in love in Los Angeles while trying to hold on to the dreams that brought them there.',
    '/uDO8zWDhfWwoFdKS4fzkUJt0Rf0.jpg', 'Damien Chazelle',
    ['Ryan Gosling', 'Emma Stone', 'John Legend'], 'United States', 1619481600, ['comfort']),
  movie('no-way-home', 634649, 'Spider-Man: No Way Home', 2021, 8.0, 'PG-13', 148,
    ['Action', 'Adventure', 'Science Fiction'],
    'With his identity exposed, Peter Parker asks for help and accidentally opens a door to every villain who knows his name.',
    '/1g0dhYtq4irTY1GPXvft6k4YLjm.jpg', 'Jon Watts',
    ['Tom Holland', 'Zendaya', 'Benedict Cumberbatch'], 'United States', 1641000600, ['spider-verse']),
  movie('top-gun-maverick', 361743, 'Top Gun: Maverick', 2022, 8.2, 'PG-13', 130,
    ['Action', 'Drama'],
    'Maverick returns to train a team for a mission that demands everything he knows about flying, and everything he has been avoiding.',
    '/62HCnUTziyWcpDaBO2i1DX17ljH.jpg', 'Joseph Kosinski',
    ['Tom Cruise', 'Miles Teller', 'Jennifer Connelly'], 'United States', 1652832000),
  movie('john-wick-4', 603692, 'John Wick: Chapter 4', 2023, 7.7, 'R', 169,
    ['Action', 'Thriller', 'Crime'],
    'John Wick takes his fight to the High Table itself, with a price on his head and a path that runs through Paris, Osaka and Berlin.',
    '/vZloFAK7NmvMGKE7VkF5UHaz0I.jpg', 'Chad Stahelski',
    ['Keanu Reeves', 'Donnie Yen', 'Bill Skarsgård'], 'United States', 1682348400),
  movie('shawshank', 278, 'The Shawshank Redemption', 1994, 8.7, 'R', 142,
    ['Drama'],
    'A banker sentenced for a crime he did not commit builds a quiet life inside prison, and a long plan around it.',
    '/q6y0Go1tsGEsmtFryDOJo3dEmqu.jpg', 'Frank Darabont',
    ['Tim Robbins', 'Morgan Freeman', 'Bob Gunton'], 'United States', 1619481600, ['modern-classics']),
  movie('pulp-fiction', 680, 'Pulp Fiction', 1994, 8.5, 'R', 154,
    ['Crime', 'Drama'],
    'Several stories of violence, fate and conversation collide across one day in Los Angeles.',
    '/d5iIlFn5s0ImszYzBPb8JPIfbXD.jpg', 'Quentin Tarantino',
    ['John Travolta', 'Samuel L. Jackson', 'Uma Thurman'], 'United States', 1619481600),
  movie('dune', 438631, 'Dune', 2021, 8.0, 'PG-13', 155,
    ['Science Fiction', 'Adventure'],
    'Paul Atreides arrives on Arrakis with his family and is drawn into a war for the most valuable substance in the universe.',
    '/d5NXSklXo0qyIYkgV94XAgMIckC.jpg', 'Denis Villeneuve',
    ['Timothée Chalamet', 'Rebecca Ferguson', 'Oscar Isaac'], 'United States', 1634083200, ['dune', 'villeneuve']),
  movie('dark-knight', 155, 'The Dark Knight', 2008, 8.5, 'PG-13', 152,
    ['Action', 'Crime', 'Drama'],
    'Batman faces a criminal who does not want money or power, only to prove that everyone can be broken.',
    '/qJ2tW6WMUDux911r6m7haRef0WH.jpg', 'Christopher Nolan',
    ['Christian Bale', 'Heath Ledger', 'Aaron Eckhart'], 'United States', 1640970000, ['gotham']),
  movie('the-matrix', 603, 'The Matrix', 1999, 8.2, 'R', 136,
    ['Science Fiction', 'Action'],
    'A hacker learns that the world he knows is a simulation and joins the fight for the people still inside it.',
    '/f89U3ADr1oiB1s9GkdPOEpXUk5H.jpg', 'Lana Wachowski, Lilly Wachowski',
    ['Keanu Reeves', 'Laurence Fishburne', 'Carrie-Anne Moss'], 'United States', 1619481600, ['mind-benders']),
  movie('into-the-spider-verse', 324857, 'Spider-Man: Into the Spider-Verse', 2018, 8.4, 'PG', 117,
    ['Animation', 'Action', 'Adventure'],
    'Teenager Miles Morales learns that anyone can wear the mask when Spider-People from other dimensions land in Brooklyn.',
    '/iiZZdoQBEYBv6id8su7ImL0oCbD.jpg', 'Bob Persichetti, Peter Ramsey, Rodney Rothman',
    ['Shameik Moore', 'Jake Johnson', 'Hailee Steinfeld'], 'United States', 1634083200, ['spider-verse']),
  movie('godfather-part-two', 240, 'The Godfather Part II', 1974, 8.6, 'R', 202,
    ['Crime', 'Drama'],
    'Michael Corleone expands the family business while the story of his father’s rise is told in parallel.',
    '/hek3koDUyRQk7FIhPXsa6mT2Zc3.jpg', 'Francis Ford Coppola',
    ['Al Pacino', 'Robert De Niro', 'Robert Duvall'], 'United States', 1619481600, ['godfather']),

  series('severance', 95396, 'Severance', 2022, 8.7, 'TV-MA', 50,
    ['Science Fiction', 'Thriller', 'Drama'],
    'Office workers at Lumon Industries undergo a procedure that separates their work memories from their personal ones, until the line starts to break.',
    '/lFf6LLrQjYldcZItzOkGmMMigP7.jpg', 'Dan Erickson',
    ['Adam Scott', 'Britt Lower', 'Patricia Arquette', 'John Turturro'], 'United States',
    [{ number: 1, episodes: 9, year: 2022 }, { number: 2, episodes: 10, year: 2025 }], 1707282000, ['prestige-tv', 'work']),
  series('the-bear', 136315, 'The Bear', 2022, 8.6, 'TV-MA', 30,
    ['Comedy', 'Drama'],
    'A fine-dining chef returns home to run his family’s sandwich shop and discovers that the hardest work is the kind you cannot plate.',
    '/sHFlbKS3WLqMnp9t2ghADIJFnuQ.jpg', 'Christopher Storer',
    ['Jeremy Allen White', 'Ayo Edebiri', 'Ebon Moss-Bachrach'], 'United States',
    [{ number: 1, episodes: 8, year: 2022 }, { number: 2, episodes: 10, year: 2023 }, { number: 3, episodes: 10, year: 2024 }], 1707282000, ['comfort', 'prestige-tv']),
  series('succession', 76331, 'Succession', 2018, 8.9, 'TV-MA', 60,
    ['Drama'],
    'The Roy family fights over a media empire while the patriarch refuses to name a successor, and everyone discovers what they are willing to do.',
    '/7HW47XbkNQ5fiwQFYGWdw9gs144.jpg', 'Jesse Armstrong',
    ['Brian Cox', 'Jeremy Strong', 'Sarah Snook', 'Kieran Culkin'], 'United States',
    [{ number: 1, episodes: 10, year: 2018 }, { number: 2, episodes: 10, year: 2019 }, { number: 3, episodes: 9, year: 2021 }, { number: 4, episodes: 10, year: 2023 }], 1703116800, ['prestige-tv', 'work']),
  series('stranger-things', 66732, 'Stranger Things', 2016, 8.6, 'TV-14', 55,
    ['Science Fiction', 'Horror', 'Drama'],
    'When a boy vanishes in Hawkins, his friends find a girl with powers and a door to a place that should not exist.',
    '/49WJfeN0moxb9IPfGn8AIqMGskD.jpg', 'The Duffer Brothers',
    ['Millie Bobby Brown', 'Finn Wolfhard', 'Winona Ryder', 'David Harbour'], 'United States',
    [{ number: 1, episodes: 8, year: 2016 }, { number: 2, episodes: 9, year: 2017 }, { number: 3, episodes: 8, year: 2019 }, { number: 4, episodes: 9, year: 2022 }], 1694653200, ['comfort']),
  series('breaking-bad', 1396, 'Breaking Bad', 2008, 9.5, 'TV-MA', 49,
    ['Crime', 'Drama', 'Thriller'],
    'A chemistry teacher with a terminal diagnosis starts cooking methamphetamine, and every decision makes the next one easier.',
    '/ggFHVNu6YYI5L9pCfOacjizRGt.jpg', 'Vince Gilligan',
    ['Bryan Cranston', 'Aaron Paul', 'Anna Gunn', 'Giancarlo Esposito'], 'United States',
    [{ number: 1, episodes: 7, year: 2008 }, { number: 2, episodes: 13, year: 2009 }, { number: 3, episodes: 13, year: 2010 }, { number: 4, episodes: 13, year: 2011 }, { number: 5, episodes: 16, year: 2012 }], 1619481600, ['prestige-tv']),
  series('the-last-of-us', 100088, 'The Last of Us', 2023, 8.8, 'TV-MA', 60,
    ['Drama', 'Action', 'Science Fiction'],
    'Twenty years after a fungal outbreak ends civilization, a smuggler escorts a teenage girl across a country that has learned to survive without hope.',
    '/uKvVjHNqB5VmOrdxqAt2F7J78ED.jpg', 'Craig Mazin, Neil Druckmann',
    ['Pedro Pascal', 'Bella Ramsey', 'Gabriel Luna'], 'United States',
    [{ number: 1, episodes: 9, year: 2023 }, { number: 2, episodes: 7, year: 2025 }], 1707282000, ['prestige-tv']),
  series('shogun', 126308, 'Shōgun', 2024, 8.6, 'TV-MA', 60,
    ['Drama', 'History', 'Adventure'],
    'An English sailor arrives in feudal Japan and becomes a piece in a struggle for power between lords who see him as both weapon and curiosity.',
    '/7O4iVfOMQmdCSxhOg1WnzG1AgYT.jpg', 'Rachel Kondo, Justin Marks',
    ['Hiroyuki Sanada', 'Cosmo Jarvis', 'Anna Sawai'], 'United States',
    [{ number: 1, episodes: 10, year: 2024 }], 1710824400, ['prestige-tv', 'historical']),
  series('fallout', 106379, 'Fallout', 2024, 8.4, 'TV-MA', 55,
    ['Science Fiction', 'Action', 'Drama'],
    'Two hundred years after the bombs, a vault dweller steps onto the surface and finds a world of scavengers, soldiers and things that never learned to die.',
    '/AnsSKR9LuK0T9bAOcPVA3PUvyWj.jpg', 'Geneva Robertson-Dworet, Graham Wagner',
    ['Ella Purnell', 'Aaron Moten', 'Walton Goggins'], 'United States',
    [{ number: 1, episodes: 8, year: 2024 }], 1712984400, ['prestige-tv']),
  series('queens-gambit', 87739, 'The Queen’s Gambit', 2020, 8.6, 'TV-MA', 60,
    ['Drama'],
    'An orphan discovers a gift for chess and turns it into a path through fame, addiction and a game that keeps asking for more.',
    '/zU0htwkhNvBQdVSIKB9s6hgVeFK.jpg', 'Scott Frank',
    ['Anya Taylor-Joy', 'Bill Camp', 'Marielle Heller'], 'United States',
    [{ number: 1, episodes: 7, year: 2020 }], 1603202400, ['prestige-tv']),
  series('chernobyl', 87108, 'Chernobyl', 2019, 9.3, 'TV-MA', 65,
    ['Drama', 'History'],
    'The people who answered for the nuclear disaster, and the cost of telling the truth to a state built on lies.',
    '/hlLXt2tOPT6RRnjiUmoxyG1LTFi.jpg', 'Craig Mazin',
    ['Jared Harris', 'Stellan Skarsgård', 'Emily Watson'], 'United States',
    [{ number: 1, episodes: 5, year: 2019 }], 1619481600, ['prestige-tv', 'historical']),
  series('ted-lasso', 97546, 'Ted Lasso', 2020, 8.8, 'TV-MA', 30,
    ['Comedy', 'Drama'],
    'An American football coach takes over an English football club and bets that kindness can win more than tactics.',
    '/5fhZdwP1DVJ0FyVH6vrFdHwpXIn.jpg', 'Bill Lawrence, Jason Sudeikis, Brendan Hunt',
    ['Jason Sudeikis', 'Hannah Waddingham', 'Brett Goldstein'], 'United States',
    [{ number: 1, episodes: 10, year: 2020 }, { number: 2, episodes: 12, year: 2021 }, { number: 3, episodes: 12, year: 2023 }], 1703116800, ['comfort']),
]

export const allTitles = catalog
export const movies = catalog.filter((title) => title.kind === 'movie')
export const shows = catalog.filter((title) => title.kind === 'series')

const byId = new Map(catalog.map((title) => [title.id, title]))
const onlineById = new Map<string, Title>()
const scannedById = new Map<string, Title>()
const serverById = new Map<string, Title>()

export function registerOnlineTitle(title: Title) {
  onlineById.set(title.id, title)
  return title
}

export function setScannedTitles(titles: Title[]) {
  scannedById.clear()
  for (const title of titles) scannedById.set(title.id, title)
}

export function setServerTitles(titles: Title[]) {
  serverById.clear()
  for (const title of titles) serverById.set(title.id, title)
}

export function registerServerTitle(title: Title) {
  const existing = serverById.get(title.id)
  serverById.set(title.id, existing ? { ...existing, ...title } : title)
  return serverById.get(title.id)!
}

export function getTitle(id: string): Title | undefined {
  return byId.get(id) ?? scannedById.get(id) ?? onlineById.get(id) ?? serverById.get(id)
}

/** Landscape key art, title logos and trailer keys resolved from TMDB. */
export function backdropPath(id: string): string | undefined {
  return backdrops[id]
}

export function logoPath(id: string): string | undefined {
  return logos[id]
}

export function trailerKey(id: string): string | undefined {
  return trailers[id]
}

export function castFor(id: string): ArtworkCast[] {
  return artworkCast[id] ?? []
}

export function stillPath(episodeId: string): string | undefined {
  return stills[episodeId]
}

export function stillFor(titleId: string, season: number, episode: number) {
  return stills[`${titleId}-s${season}e${episode}`]
}

export const featuredIds = ['dune-part-two', 'severance', 'the-batman', 'shogun', 'past-lives']

export const collections: Collection[] = [
  { id: 'dune', name: 'The Dune Collection', overview: 'Denis Villeneuve’s sweeping adaptation of Frank Herbert’s desert epic.', titleIds: ['dune', 'dune-part-two'] },
  { id: 'spider-verse', name: 'Spider-Verse', overview: 'Miles Morales and the Spider-People who share his story.', titleIds: ['into-the-spider-verse', 'across-the-spider-verse', 'no-way-home'] },
  { id: 'godfather', name: 'The Godfather Collection', overview: 'The Corleone family, from rise to reckoning.', titleIds: ['the-godfather', 'godfather-part-two'] },
  { id: 'mad-max', name: 'Mad Max', overview: 'George Miller’s wasteland, on the road and on the edge.', titleIds: ['mad-max-fury-road', 'furiosa'] },
  { id: 'villeneuve', name: 'Denis Villeneuve', overview: 'Large-scale science fiction with a patient, human centre.', titleIds: ['dune', 'dune-part-two', 'arrival', 'blade-runner-2049'] },
  { id: 'prestige-tv', name: 'Prestige Television', overview: 'Shows that treat a season like a novel.', titleIds: ['severance', 'succession', 'shogun', 'chernobyl'] },
  { id: 'mind-benders', name: 'Mind Benders', overview: 'Films that change the shape of the room on the way out.', titleIds: ['inception', 'the-matrix', 'everything-everywhere', 'arrival', 'blade-runner-2049'] },
  { id: 'modern-classics', name: 'Modern Classics', overview: 'The films of the last decade that already feel permanent.', titleIds: ['parasite', 'whiplash', 'past-lives', 'poor-things', 'social-network'] },
  { id: 'comfort', name: 'Comfort Watches', overview: 'Warm, funny and better on the second watch.', titleIds: ['ted-lasso', 'grand-budapest', 'la-la-land', 'the-bear'] },
  { id: 'gotham', name: 'Gotham at Night', overview: 'The city, the cowl and the cost of both.', titleIds: ['the-batman', 'dark-knight'] },
  { id: 'historical', name: 'Based on History', overview: 'The past, replayed with the volume up.', titleIds: ['oppenheimer', 'shogun', 'chernobyl'] },
  { id: 'work', name: 'Work, Unfiltered', overview: 'Offices, kitchens and boardrooms where the job is never just the job.', titleIds: ['severance', 'the-bear', 'succession'] },
]

const collectionById = new Map(collections.map((collection) => [collection.id, collection]))

export function getCollection(id: string): Collection | undefined {
  return collectionById.get(id)
}

export function collectionTitles(id: string): Title[] {
  const collection = getCollection(id)
  if (!collection) return []
  return collection.titleIds.map(getTitle).filter((title): title is Title => Boolean(title))
}

export function collectionsForTitle(id: string): Collection[] {
  return collections.filter((collection) => collection.titleIds.includes(id))
}

export const genreList = Array.from(
  catalog.reduce((genres, title) => {
    for (const genre of title.genres) genres.add(genre)
    return genres
  }, new Set<string>()),
).sort()

type ProgressSeed = { position: number; duration: number; season?: number; episode?: number }

export const initialProgress: Record<string, ProgressSeed> = {
  'dune-part-two': { position: 4290, duration: 9960 },
  severance: { position: 1860, duration: 3000, season: 2, episode: 3 },
  'the-bear': { position: 324, duration: 1800, season: 3, episode: 2 },
  'past-lives': { position: 504, duration: 6300 },
  'the-last-of-us': { position: 2556, duration: 3600, season: 2, episode: 1 },
}

export const initialWatchlist = ['across-the-spider-verse', 'shogun', 'the-bear', 'poor-things', 'severance']

export const initialDownloads = ['dune-part-two', 'severance', 'the-bear', 'parasite', 'shogun']

export const nextUpSeed = [
  { titleId: 'severance', season: 2, episode: 5 },
  { titleId: 'the-bear', season: 3, episode: 3 },
  { titleId: 'the-last-of-us', season: 2, episode: 2 },
  { titleId: 'shogun', season: 1, episode: 8 },
]

const episodeTitles: Record<string, Record<number, string[]>> = {
  severance: {
    1: ['Good News About Hell', 'Half Loop', 'In Perpetuity', 'The You You Are', 'The Grim Barbarity of Optics and Design', 'Hide and Seek', 'Defiant Jazz', 'What’s for Dinner?', 'The We We Are'],
    2: ['Hello, Ms. Cobel', 'Goodbye, Mrs. Selvig', 'Who Is Alive?', 'Woe’s Hollow', 'Trojan’s Horse', 'Attila', 'Chikhai Bardo', 'Sweet Vitriol', 'The After Hours', 'Cold Harbor'],
  },
  'the-bear': {
    1: ['System', 'Hands', 'Brigade', 'Dogs', 'Sheridan', 'Ceres', 'Review', 'Braciole'],
    2: ['Beef', 'Pasta', 'Sundae', 'Honeydew', 'Pop', 'Fishes', 'Forks', 'Bolol', 'Omelette', 'The Bear'],
    3: ['Tomorrow', 'Next', 'Doors', 'Violet', 'Children', 'Napkins', 'Ice Chips', 'Legacy', 'Apologies', 'Forever'],
  },
  succession: {
    1: ['Celebration', 'Shit Show at the Fuck Factory', 'Lifeboats', 'Sad Sack Wasp Trap', 'I Went to Market', 'Which Side Are You On?', 'Austerlitz', 'Prague', 'Pre-Nuptial', 'Nobody Is Ever Missing'],
    2: ['The Summer Palace', 'Vaulter', 'Hunting', 'Safe Room', 'Tern Haven', 'Argestes', 'Return', 'Dundee', 'DC', 'This Is Not for Tears'],
    3: ['Secession', 'Mass in Time of War', 'The Disruption', 'Lion in the Meadow', 'Retired Janitors of Idaho', 'What It Takes', 'Too Much Birthday', 'Chiantishire', 'All the Bells Say'],
    4: ['The Munsters', 'Rehearsal', 'Connor’s Wedding', 'Honeymoon States', 'Kill List', 'Living+', 'Tailgate Party', 'America Decides', 'Church and State', 'With Open Eyes'],
  },
  'stranger-things': {
    1: ['The Vanishing of Will Byers', 'The Weirdo on Maple Street', 'Holly, Jolly', 'The Body', 'The Flea and the Acrobat', 'The Monster', 'The Bathtub', 'The Upside Down'],
    2: ['Chapter One: MADMAX', 'Chapter Two: Trick or Treat, Freak', 'Chapter Three: The Pollywog', 'Chapter Four: Will the Wise', 'Chapter Five: Dig Dug', 'Chapter Six: The Spy', 'Chapter Seven: The Lost Sister', 'Chapter Eight: The Mind Flayer', 'Chapter Nine: The Gate'],
    3: ['Suzie, Do You Copy?', 'The Mall Rats', 'The Case of the Missing Lifeguard', 'The Sauna Test', 'The Flayed', 'E Pluribus Unum', 'The Bite', 'The Battle of Starcourt'],
    4: ['The Hellfire Club', 'Vecna’s Curse', 'The Monster and the Superhero', 'Dear Billy', 'The Nina Project', 'The Dive', 'The Massacre at Hawkins Lab', 'Papa', 'The Piggyback'],
  },
  'breaking-bad': {
    1: ['Pilot', 'Cat’s in the Bag...', '...And the Bag’s in the River', 'Cancer Man', 'Gray Matter', 'Crazy Handful of Nothin’', 'A No-Rough-Stuff-Type Deal'],
  },
  'the-last-of-us': {
    1: ['When You’re Lost in the Darkness', 'Infected', 'Long, Long Time', 'Kin', 'Left Behind', 'Kin', 'When We Are in Need', 'Look for the Light', 'Look for the Light'],
    2: ['Future Days', 'Through the Valley', 'The Path', 'Day One', 'The Price', 'The Other Side', 'Convergence'],
  },
  shogun: {
    1: ['Anjin', 'Servants of Two Masters', 'Tomorrow Is Tomorrow', 'The Eightfold Fence', 'Broken to the Fist', 'Ladies of the Willow World', 'A Stick of Time', 'The Abyss of Life', 'Crimson Sky', 'A Dream of a Dream'],
  },
  fallout: {
    1: ['The End', 'The Target', 'The Head', 'The Ghouls', 'The Past', 'The Trap', 'The Radio', 'The Beginning'],
  },
  'queens-gambit': {
    1: ['Openings', 'Exchanges', 'Doubled Pawns', 'Middle Game', 'Fork', 'Flamboyant', 'End Game'],
  },
  chernobyl: {
    1: ['1:23:45', 'Please Remain Calm', 'Open Wide, O Earth', 'The Happiness of All Mankind', 'Vichnaya Pamyat'],
  },
  'ted-lasso': {
    1: ['Pilot', 'Biscuits', 'Trent Crimm: The Independent', 'For the Children', 'Tan Lines', 'Two Aces', 'Make Rebecca Great Again', 'The Diamond Dogs', 'All Apologies', 'The Hope That Kills You'],
    2: ['Goodbye Earl', 'Lavender', 'Do the Right-est Thing', 'Carol of the Bells', 'Rainbow', 'The Signal', 'Headspace', 'Man City', 'Beard After Hours', 'No Weddings and a Funeral', 'Midnight Train to Royston', 'Inverting the Pyramid of Success'],
    3: ['Smells Like Mean Spirit', '(I Don’t Want to Go to) Chelsea', '4-5-1', 'Big Week', 'Signs', 'Sunflowers', 'The Strings That Bind Us', 'We’ll Never Have Paris', 'La Locker Room Aux Folles', 'International Break', 'Mom City', 'So Long, Farewell'],
  },
}

export type Episode = {
  id: string
  titleId: string
  season: number
  episode: number
  name: string
  overview: string
  runtime: number
  stillPath: string
  /** Flux Server file and item ids for direct playback and progress sync. */
  fileId?: number | null
  itemId?: number | null
}

const synopsisFragments = [
  'A quiet discovery forces everyone to reconsider how much they are willing to lose.',
  'An old promise comes back at the worst possible time, and the room divides.',
  'What starts as a routine day becomes the one everyone will remember.',
  'Two people finally say the thing they have been circling for years.',
  'The plan works, which is exactly when the real trouble begins.',
]

export function episodesFor(title: Title, seasonNumber: number): Episode[] {
  const online = title.onlineEpisodes?.[seasonNumber]
  if (online?.length) return online
  const season = title.seasons?.find((entry) => entry.number === seasonNumber)
  if (!season) return []
  const names = episodeTitles[title.id]?.[seasonNumber]
  return Array.from({ length: season.episodes }, (_, index) => {
    const episode = index + 1
    const id = `${title.id}-s${seasonNumber}e${episode}`
    const meta = episodeMeta[id]
    return {
      id,
      titleId: title.id,
      season: seasonNumber,
      episode,
      name: meta?.name || names?.[index] || `Episode ${episode}`,
      overview: meta?.overview || synopsisFragments[(title.tmdbId + seasonNumber + episode) % synopsisFragments.length]!,
      runtime: meta?.runtime || title.runtime,
      stillPath: stills[id] ?? title.posterPath,
    }
  })
}

export function episodeName(title: Title, season: number, episode: number) {
  return title.onlineEpisodes?.[season]?.find((entry) => entry.episode === episode)?.name
    ?? episodeTitles[title.id]?.[season]?.[episode - 1]
    ?? `Episode ${episode}`
}

export function seasonCount(title: Title) {
  return title.seasons?.length ?? 0
}

export function totalEpisodes(title: Title) {
  return title.seasons?.reduce((total, season) => total + season.episodes, 0) ?? 0
}

export function relatedTitles(title: Title, limit = 12): Title[] {
  return catalog
    .filter((entry) => entry.id !== title.id)
    .map((entry) => ({
      entry,
      score:
        entry.genres.filter((genre) => title.genres.includes(genre)).length * 4 +
        entry.collectionIds.filter((id) => title.collectionIds.includes(id)).length * 6 +
        (entry.kind === title.kind ? 1 : 0),
    }))
    .sort((a, b) => b.score - a.score || b.entry.rating - a.entry.rating)
    .slice(0, limit)
    .map((entry) => entry.entry)
}

export function searchEpisodes(query: string): { title: Title; episode: Episode }[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const hits: { title: Title; episode: Episode }[] = []
  for (const title of catalog) {
    if (title.kind !== 'series') continue
    const titleMatches = title.name.toLowerCase().includes(needle)
    for (const season of title.seasons ?? []) {
      for (const episode of episodesFor(title, season.number)) {
        if (
          titleMatches ||
          episode.name.toLowerCase().includes(needle) ||
          episode.overview.toLowerCase().includes(needle)
        ) {
          hits.push({ title, episode })
          if (hits.length >= 24) return hits
        }
      }
    }
  }
  return hits
}

export function searchTitles(query: string): Title[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  return catalog.filter((title) =>
    title.name.toLowerCase().includes(needle) ||
    title.genres.some((genre) => genre.toLowerCase().includes(needle)) ||
    title.cast.some((person) => person.toLowerCase().includes(needle)) ||
    title.director.toLowerCase().includes(needle),
  )
}

export const trendingSearches = ['Severance', 'Dune', 'Shōgun', 'The Bear', 'Oppenheimer', 'Past Lives', 'Succession']

export const upcomingEpisodes = [
  { titleId: 'the-bear', season: 3, episode: 4, offset: -2 },
  { titleId: 'succession', season: 4, episode: 9, offset: -1 },
  { titleId: 'severance', season: 2, episode: 9, offset: 1 },
  { titleId: 'the-bear', season: 3, episode: 6, offset: 1 },
  { titleId: 'the-last-of-us', season: 2, episode: 3, offset: 2 },
  { titleId: 'shogun', season: 1, episode: 9, offset: 3 },
  { titleId: 'fallout', season: 1, episode: 7, offset: 4 },
  { titleId: 'severance', season: 2, episode: 10, offset: 5 },
  { titleId: 'ted-lasso', season: 3, episode: 11, offset: 6 },
]

export function dateFromOffset(offset: number): string {
  const date = new Date()
  date.setDate(date.getDate() + offset)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function dayLabel(date: string) {
  const target = new Date(`${date}T12:00:00`)
  const today = new Date(`${dateFromOffset(0)}T12:00:00`)
  const offset = Math.round((target.getTime() - today.getTime()) / 86_400_000)
  const name = offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : offset === -1 ? 'Yesterday' : target.toLocaleDateString(undefined, { weekday: 'long' })
  return { name, date: target.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }), past: offset < 0 }
}

export const libraryFolders = [
  { id: 'movies', name: 'Movies', path: '/Media/Movies', files: 412, bytes: 324_000_000_000, icon: 'film' },
  { id: 'tv', name: 'TV Shows', path: '/Media/TV', files: 1_284, bytes: 682_000_000_000, icon: 'tv' },
  { id: 'documentaries', name: 'Documentaries', path: '/Media/Documentaries', files: 38, bytes: 94_000_000_000, icon: 'film' },
  { id: 'anime', name: 'Anime', path: '/Media/Anime', files: 196, bytes: 148_000_000_000, icon: 'tv' },
]

export const demoFiles = [
  { id: 'f1', titleId: 'dune-part-two', name: 'Dune.Part.Two.2024.2160p.WEB-DL.mkv', bytes: 22_400_000_000 },
  { id: 'f2', titleId: 'severance', name: 'Severance.S02E03.2160p.ATVP.WEB-DL.mkv', bytes: 8_700_000_000 },
  { id: 'f3', titleId: 'the-bear', name: 'The.Bear.S03E02.1080p.WEB-DL.mkv', bytes: 1_900_000_000 },
  { id: 'f4', titleId: 'shogun', name: 'Shogun.S01E07.2160p.DSNP.WEB-DL.mkv', bytes: 9_200_000_000 },
  { id: 'f5', titleId: 'parasite', name: 'Parasite.2019.1080p.BluRay.x264.mkv', bytes: 12_800_000_000 },
  { id: 'f6', titleId: 'past-lives', name: 'Past.Lives.2023.1080p.BluRay.mkv', bytes: 9_600_000_000 },
]
