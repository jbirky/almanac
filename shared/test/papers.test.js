import { describe, expect, it } from 'vitest';
import {
  PaperError,
  arxivOfBibcode,
  arxivQuery,
  byline,
  citation,
  findPaperLink,
  lookupPaper,
  paperRef,
  readAds,
  readArxivFeed,
  readCsl,
  searchPapers,
  shortRef,
  surname,
  titleWithPaper,
} from '../src/papers.js';

const ARXIV_FEED = `<?xml version='1.0' encoding='UTF-8'?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>arXiv Query: id_list=1706.03762</title>
  <entry>
    <id>http://arxiv.org/abs/1706.03762v7</id>
    <title>Attention Is All You
  Need</title>
    <published>2017-06-12T17:57:34Z</published>
    <author>
      <name>Ashish Vaswani</name>
    </author>
    <author>
      <name>Noam Shazeer</name>
    </author>
    <author>
      <name>Aidan N. Gomez</name>
    </author>
  </entry>
</feed>`;

const EMPTY_FEED = `<?xml version='1.0' encoding='UTF-8'?><feed xmlns="http://www.w3.org/2005/Atom"><title>arXiv Query</title></feed>`;

// A stand-in for fetch: answers by address, and keeps what was asked.
function fakeFetch(routes) {
  const asked = [];
  const fetch = async (url, init) => {
    asked.push({ url, headers: init.headers });
    for (const [prefix, answer] of Object.entries(routes)) {
      if (url.startsWith(prefix)) {
        const { status = 200, type = 'application/json', body } = answer;
        return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': type } });
      }
    }
    return new Response('Not here', { status: 404 });
  };
  return { fetch, asked };
}

describe('paper links', () => {
  it('reads arXiv links, old and new ids, versions and PDFs, and arXiv: names', () => {
    expect(paperRef('https://arxiv.org/abs/2401.12345')).toEqual({ kind: 'arxiv', id: '2401.12345', url: 'https://arxiv.org/abs/2401.12345' });
    expect(paperRef('https://arxiv.org/pdf/2310.01234v2.pdf')).toMatchObject({ id: '2310.01234v2', url: 'https://arxiv.org/pdf/2310.01234v2.pdf' });
    expect(paperRef('https://export.arxiv.org/abs/1301.1234')).toMatchObject({ kind: 'arxiv', id: '1301.1234' });
    expect(paperRef('arxiv.org/abs/astro-ph/0601001')).toMatchObject({ id: 'astro-ph/0601001', url: 'https://arxiv.org/abs/astro-ph/0601001' });
    expect(paperRef('arXiv:1706.03762v7')).toEqual({ kind: 'arxiv', id: '1706.03762v7', url: 'https://arxiv.org/abs/1706.03762v7' });
    expect(paperRef('https://arxiv.org/list/astro-ph/new')).toBeNull();
  });

  it('reads DOIs: bare, doi:, doi.org, and in a publisher’s address', () => {
    expect(paperRef('10.1038/nature14539')).toEqual({ kind: 'doi', id: '10.1038/nature14539', url: 'https://doi.org/10.1038/nature14539' });
    expect(paperRef('doi:10.3847/1538-4357/ab1234')).toMatchObject({ id: '10.3847/1538-4357/ab1234' });
    expect(paperRef('https://dx.doi.org/10.1093/mnras/stab123')).toMatchObject({ id: '10.1093/mnras/stab123', url: 'https://dx.doi.org/10.1093/mnras/stab123' });
    expect(paperRef('https://www.science.org/doi/full/10.1126/science.abc1234')).toMatchObject({ id: '10.1126/science.abc1234' });
    expect(paperRef('https://iopscience.iop.org/article/10.3847/1538-4357/ac1234/pdf')).toMatchObject({ id: '10.3847/1538-4357/ac1234' });
    expect(paperRef('https://www.nature.com/articles/s41586-020-2649-2')).toMatchObject({ id: '10.1038/s41586-020-2649-2' });
    expect(paperRef('https://example.com/papers?doi=10.1000/xyz')).toMatchObject({ id: '10.1000/xyz' });
    expect(paperRef('https://example.com/2025/01/03/post')).toBeNull();
  });

  it('reads ADS and SciX links, the bibcode unescaped', () => {
    expect(paperRef('https://ui.adsabs.harvard.edu/abs/2016ApJ...831...20H/abstract')).toEqual({
      kind: 'ads',
      id: '2016ApJ...831...20H',
      url: 'https://ui.adsabs.harvard.edu/abs/2016ApJ...831...20H/abstract',
    });
    expect(paperRef('https://ui.adsabs.harvard.edu/abs/2020A%26A...641A...6P/abstract')).toMatchObject({ id: '2020A&A...641A...6P' });
    expect(paperRef('https://ui.adsabs.harvard.edu/#abs/2017arXiv170603762V/abstract')).toMatchObject({ id: '2017arXiv170603762V' });
    expect(paperRef('https://scixplorer.org/abs/2016ApJ...831...20H/abstract')).toMatchObject({ kind: 'ads' });
    expect(paperRef('https://ui.adsabs.harvard.edu/search/q=star')).toBeNull();
  });

  it('finds a paper in a line, leaving out the brackets and punctuation around it', () => {
    const line = 'read (arXiv:1706.03762), then the rest';
    const ref = findPaperLink(line);
    expect(line.slice(ref.start, ref.end)).toBe('arXiv:1706.03762');
    expect(findPaperLink('see 10.1016/S0014-5793(01)03313-0.')).toMatchObject({ id: '10.1016/S0014-5793(01)03313-0' });
    expect(findPaperLink('nothing to look up at 10.30 tomorrow')).toBeNull();
  });

  it('puts the citation, or else the short name, where the link was', () => {
    const title = 'read https://arxiv.org/abs/1706.03762 before group meeting';
    const ref = findPaperLink(title);
    expect(titleWithPaper(title, ref, 'Vaswani et al. 2017, Attention Is All You Need')).toBe(
      'read Vaswani et al. 2017, Attention Is All You Need before group meeting',
    );
    expect(titleWithPaper(title, ref)).toBe('read arXiv:1706.03762 before group meeting');
    expect(shortRef(paperRef('10.1038/nature14539'))).toBe('doi:10.1038/nature14539');
    expect(shortRef(paperRef('https://ui.adsabs.harvard.edu/abs/2016ApJ...831...20H'))).toBe('2016ApJ...831...20H');
  });
});

describe('naming papers', () => {
  it('cites by surname: one, two, or the first et al.', () => {
    expect(citation({ authors: ['Gould'], year: 2006, title: 'Hot Jupiters' })).toBe('Gould 2006, Hot Jupiters');
    expect(citation({ authors: ['Hogg', 'Foreman-Mackey'], year: 2018, title: 'MCMC' })).toBe('Hogg & Foreman-Mackey 2018, MCMC');
    expect(citation({ authors: ['Vaswani', 'Shazeer', 'Parmar'], year: 2017, title: 'Attention' })).toBe('Vaswani et al. 2017, Attention');
    expect(citation({ authors: [], year: null, title: 'Untraced' })).toBe('Untraced');
  });

  it('finds the surname in names written either way', () => {
    expect(surname('Ashish Vaswani')).toBe('Vaswani');
    expect(surname('Roeland P. van der Marel')).toBe('van der Marel');
    expect(surname('van der Marel, R. P.')).toBe('van der Marel');
    expect(surname('Martin Luther King Jr.')).toBe('King');
    expect(surname('Planck Collaboration')).toBe('Planck Collaboration');
  });

  it('reads arXiv’s feed, CSL-JSON from doi.org and an ADS answer', () => {
    expect(readArxivFeed(ARXIV_FEED)).toEqual({ title: 'Attention Is All You Need', authors: ['Vaswani', 'Shazeer', 'Gomez'], year: 2017 });
    expect(readArxivFeed(EMPTY_FEED)).toBeNull();
    expect(
      readCsl({
        title: 'The <i>Gaia</i> mission &amp; its first data.',
        author: [{ family: 'Prusti', given: 'T.' }, { literal: 'Gaia Collaboration' }],
        issued: { 'date-parts': [[2016, 11]] },
      }),
    ).toEqual({ title: 'The Gaia mission & its first data', authors: ['Prusti', 'Gaia Collaboration'], year: 2016 });
    expect(readCsl({ author: [] })).toBeNull();
    expect(readAds({ response: { docs: [{ title: ['A <SUP>3</SUP>He survey'], author: ['Hogg, David W.', 'Foreman-Mackey, Daniel'], year: '2018' }] } })).toEqual({
      title: 'A 3He survey',
      authors: ['Hogg', 'Foreman-Mackey'],
      year: 2018,
    });
    expect(arxivOfBibcode('2017arXiv170603762V')).toBe('1706.03762');
    expect(arxivOfBibcode('2013arXiv1301.1234S')).toBe('1301.1234');
    expect(arxivOfBibcode('2016ApJ...831...20H')).toBeNull();
  });
});

describe('looking papers up', () => {
  it('asks arXiv for an arXiv paper, and says when it has none', async () => {
    const { fetch, asked } = fakeFetch({ 'https://export.arxiv.org/api/query?id_list=1706.03762': { type: 'application/atom+xml', body: ARXIV_FEED } });
    const found = await lookupPaper(paperRef('arXiv:1706.03762'), { fetch });
    expect(found.citation).toBe('Vaswani et al. 2017, Attention Is All You Need');
    expect(asked[0].headers['User-Agent']).toMatch(/^Almanac/);

    const none = fakeFetch({ 'https://export.arxiv.org/': { type: 'application/atom+xml', body: EMPTY_FEED } });
    await expect(lookupPaper(paperRef('arXiv:2501.99999'), { fetch: none.fetch })).rejects.toThrow('arXiv has no paper 2501.99999.');
  });

  it('asks doi.org for CSL-JSON for a DOI', async () => {
    const { fetch, asked } = fakeFetch({
      'https://doi.org/10.1038/nature14539': {
        body: { title: 'Deep learning', author: [{ family: 'LeCun' }, { family: 'Bengio' }, { family: 'Hinton' }], issued: { 'date-parts': [[2015, 5]] } },
      },
    });
    expect((await lookupPaper(paperRef('10.1038/nature14539'), { fetch })).citation).toBe('LeCun et al. 2015, Deep learning');
    expect(asked[0].headers.Accept).toBe('application/vnd.citationstyles.csl+json');
    await expect(lookupPaper(paperRef('10.9999/nope'), { fetch })).rejects.toThrow('doi.org doesn’t know the DOI 10.9999/nope.');
    const html = fakeFetch({ 'https://doi.org/': { type: 'text/html', body: '<html></html>' } });
    await expect(lookupPaper(paperRef('10.1000/xyz'), { fetch: html.fetch })).rejects.toThrow('There are no details to read for the DOI 10.1000/xyz.');
  });

  it('asks ADS with a token, arXiv for a preprint’s bibcode without one, and otherwise says a token is needed', async () => {
    const answer = { response: { docs: [{ title: ['Planets'], author: ['Huang, C. X.'], year: '2016' }] } };
    const { fetch, asked } = fakeFetch({ 'https://api.adsabs.harvard.edu/v1/search/query': { body: answer } });
    const bibcode = paperRef('https://ui.adsabs.harvard.edu/abs/2016ApJ...831...20H/abstract');
    expect((await lookupPaper(bibcode, { fetch, adsToken: 'secret' })).citation).toBe('Huang 2016, Planets');
    expect(asked[0].headers.Authorization).toBe('Bearer secret');
    expect(new URL(asked[0].url).searchParams.get('q')).toBe('bibcode:"2016ApJ...831...20H"');

    const err = await lookupPaper(bibcode, { fetch }).catch((e) => e);
    expect(err).toBeInstanceOf(PaperError);
    expect(err.message).toContain('ADS_API_TOKEN');

    const arxiv = fakeFetch({ 'https://export.arxiv.org/api/query?id_list=1706.03762': { type: 'application/atom+xml', body: ARXIV_FEED } });
    const preprint = paperRef('https://ui.adsabs.harvard.edu/abs/2017arXiv170603762V/abstract');
    expect((await lookupPaper(preprint, { fetch: arxiv.fetch })).citation).toBe('Vaswani et al. 2017, Attention Is All You Need');
  });

  it('says when a site can’t be reached', async () => {
    const fetch = async () => {
      throw new TypeError('fetch failed');
    };
    await expect(lookupPaper(paperRef('arXiv:1706.03762'), { fetch })).rejects.toThrow('Couldn’t reach arXiv.');
  });
});

// An arXiv search's answer: Tool Attention, Vaswani, and Birky with the journal's DOI.
const SEARCH_FEED = `<?xml version='1.0' encoding='UTF-8'?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>http://arxiv.org/abs/2104.00001v2</id>
    <title>Tool Attention Is All You Need</title>
    <published>2021-04-01T00:00:00Z</published>
    <author><name>Ann Other</name></author>
  </entry>
  <entry>
    <id>http://arxiv.org/abs/1706.03762v7</id>
    <title>Attention Is All You Need</title>
    <published>2017-06-12T17:57:34Z</published>
    <author><name>Ashish Vaswani</name></author>
    <author><name>Noam Shazeer</name></author>
    <author><name>Aidan N. Gomez</name></author>
  </entry>
  <entry>
    <id>http://arxiv.org/abs/2001.10601v1</id>
    <title>Temperatures and Metallicities of M dwarfs in the APOGEE Survey</title>
    <published>2020-01-28T00:00:00Z</published>
    <author><name>Jessica Birky</name></author>
    <arxiv:doi xmlns:arxiv="http://arxiv.org/schemas/atom">10.3847/1538-4357/ab7004</arxiv:doi>
  </entry>
</feed>`;

// Crossref's answer: Vaswani again (filed in 2025), Birky's journal version under another title,
// a journal article, and what isn't a paper or has no authors.
const CROSSREF_ANSWER = {
  message: {
    items: [
      { type: 'posted-content', DOI: '10.5555/redeposit', title: ['Attention Is All You Need'], author: [{ family: 'Vaswani' }, { family: 'Shazeer' }, { family: 'Gomez' }], issued: { 'date-parts': [[2025]] } },
      { type: 'journal-article', DOI: '10.3847/1538-4357/AB7004', title: ['M dwarf temperatures from APOGEE'], author: [{ family: 'Birky' }], issued: { 'date-parts': [[2020, 3]] } },
      { type: 'journal-article', DOI: '10.1000/astro', title: ['Attention is all you need in <i>astronomy</i>'], author: [{ family: 'Smith' }, { family: 'Jones' }], issued: { 'date-parts': [[2022]] }, 'container-title': ['The Astrophysical Journal'] },
      { type: 'dataset', DOI: '10.1000/data', title: ['Attention Is All You Need data'], author: [{ family: 'Vaswani' }] },
      { type: 'journal-article', DOI: '10.1000/notice', title: ['Attention Is All You Need'], author: [] },
    ],
  },
};

describe('searching for papers', () => {
  it('asks arXiv for every word but those it doesn’t index, and for quoted phrases as written', () => {
    expect(arxivQuery('attention is all you need')).toBe('all:attention AND all:all AND all:you AND all:need');
    expect(arxivQuery('Birky "M dwarfs" APOGEE')).toBe('all:birky AND all:"m dwarfs" AND all:apogee');
    expect(arxivQuery('TRAPPIST-1 flares')).toBe('all:trappist AND all:1 AND all:flares');
    expect(arxivQuery('is it')).toBe('all:"is it"');
  });

  it('searches arXiv and Crossref together: the closest titles first, each paper once, as its arXiv preprint', async () => {
    const { fetch, asked } = fakeFetch({
      'https://export.arxiv.org/api/query?': { type: 'application/atom+xml', body: SEARCH_FEED },
      'https://api.crossref.org/works?': { body: CROSSREF_ANSWER },
    });
    const found = await searchPapers('attention is all you need', { fetch });
    expect(found.source).toBe('arXiv and Crossref');
    expect(found.missing).toEqual([]);
    expect(found.papers.map((p) => [p.kind, p.url, p.citation, p.venue])).toEqual([
      ['arxiv', 'https://arxiv.org/abs/1706.03762', 'Vaswani et al. 2017, Attention Is All You Need', 'arXiv'],
      ['arxiv', 'https://arxiv.org/abs/2104.00001', 'Other 2021, Tool Attention Is All You Need', 'arXiv'],
      ['doi', 'https://doi.org/10.1000/astro', 'Smith & Jones 2022, Attention is all you need in astronomy', 'The Astrophysical Journal'],
      ['arxiv', 'https://arxiv.org/abs/2001.10601', 'Birky 2020, Temperatures and Metallicities of M dwarfs in the APOGEE Survey', 'arXiv'],
    ]);
    expect(found.papers[0]).toMatchObject({ id: '1706.03762', title: 'Attention Is All You Need', authors: ['Vaswani', 'Shazeer', 'Gomez'], year: 2017, byline: 'Vaswani et al. 2017' });
    const arxiv = new URL(asked.find((a) => a.url.includes('arxiv')).url);
    expect(arxiv.searchParams.get('search_query')).toBe('all:attention AND all:all AND all:you AND all:need');
    expect(new URL(asked.find((a) => a.url.includes('crossref')).url).searchParams.get('query.bibliographic')).toBe('attention is all you need');
    expect((await searchPapers('attention is all you need', { fetch, limit: 2 })).papers).toHaveLength(2);
  });

  it('shows what one site found when the other doesn’t answer, and says why when neither does', async () => {
    const half = fakeFetch({
      'https://export.arxiv.org/api/query?': { type: 'application/atom+xml', body: SEARCH_FEED },
      'https://api.crossref.org/works?': { status: 503, body: 'Down' },
    });
    const found = await searchPapers('apogee', { fetch: half.fetch });
    expect(found).toMatchObject({ source: 'arXiv', missing: ['Crossref'] });
    expect(found.papers[0].citation).toBe('Birky 2020, Temperatures and Metallicities of M dwarfs in the APOGEE Survey');

    const offline = async () => {
      throw new TypeError('fetch failed');
    };
    await expect(searchPapers('apogee', { fetch: offline })).rejects.toThrow('Couldn’t reach arXiv.');
    const empty = await searchPapers(' ?! ', { fetch: offline }).catch((e) => e);
    expect(empty).toBeInstanceOf(PaperError);
    expect(empty.message).toMatch(/^Type words/);
  });

  it('searches ADS alone with a token, as typed', async () => {
    const answer = { response: { docs: [{ bibcode: '2020ApJ...892...31B', title: ['Temperatures and Metallicities of M Dwarfs in the APOGEE Survey'], author: ['Birky, Jessica', 'Hogg, David W.', 'Mann, Andrew W.', 'Burgasser, Adam'], year: '2020', pub: 'The Astrophysical Journal' }] } };
    const { fetch, asked } = fakeFetch({ 'https://api.adsabs.harvard.edu/v1/search/query': { body: answer } });
    const found = await searchPapers('author:"Birky" apogee', { fetch, adsToken: 'secret' });
    expect(found).toMatchObject({ source: 'ADS', missing: [] });
    expect(found.papers).toEqual([
      {
        kind: 'ads',
        id: '2020ApJ...892...31B',
        url: 'https://ui.adsabs.harvard.edu/abs/2020ApJ...892...31B/abstract',
        title: 'Temperatures and Metallicities of M Dwarfs in the APOGEE Survey',
        authors: ['Birky', 'Hogg', 'Mann', 'Burgasser'],
        year: 2020,
        venue: 'The Astrophysical Journal',
        byline: 'Birky et al. 2020',
        citation: 'Birky et al. 2020, Temperatures and Metallicities of M Dwarfs in the APOGEE Survey',
      },
    ]);
    expect(asked).toHaveLength(1);
    expect(asked[0].headers.Authorization).toBe('Bearer secret');
    expect(new URL(asked[0].url).searchParams.get('q')).toBe('author:"Birky" apogee');

    const refused = fakeFetch({ 'https://api.adsabs.harvard.edu/': { status: 401, body: {} } });
    await expect(searchPapers('apogee', { fetch: refused.fetch, adsToken: 'old' })).rejects.toThrow('ADS turned down the API token.');
  });

  it('names who wrote a paper and when, as its citation starts', () => {
    expect(byline({ authors: ['Hogg', 'Foreman-Mackey'], year: 2018 })).toBe('Hogg & Foreman-Mackey 2018');
    expect(byline({ authors: [], year: null })).toBe('');
  });
});
