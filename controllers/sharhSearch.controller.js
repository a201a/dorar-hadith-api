const nodeFetch = require('node-fetch');
const { decode } = require('html-entities');
const { parseHTML } = require('linkedom');

const catchAsync = require('../utils/catchAsync');
const sendSuccess = require('../utils/sendSuccess');
const cache = require('../utils/cache');

const getSharhById = async (sharhId) => {
  if (!sharhId) {
    throw new Error('لم يُعثر على معرّف شرح للحديث في نتائج الدرر السنية');
  }

  const url = `https://www.dorar.net/hadith/sharh/${encodeURIComponent(sharhId)}`;
  const response = await nodeFetch(url);

  if (response.status === 404) throw new Error('Sharh not found');
  if (!response.ok) {
    throw new Error(`تعذر جلب صفحة الشرح من الدرر السنية (HTTP ${response.status})`);
  }

  const html = decode(await response.text());
  const doc = parseHTML(html).document;

  const article = doc.querySelector('article');
  if (!article) {
    throw new Error('لم يُعثر على نص الحديث في صفحة الشرح؛ قد تكون بنية موقع الدرر السنية قد تغيّرت');
  }

  const hadith = article.textContent.replace(/-\\s*/g, '').trim();
  const primaryTexts = [...doc.querySelectorAll('.primary-text-color')].map((el) =>
    el.textContent.trim(),
  );
  const [rawi, mohdith, book, numberOrPage, grade, takhrij] = primaryTexts;

  const sharhHeading = doc.querySelector('.text-justify');
  const sharhElement = sharhHeading?.nextElementSibling;
  const sharh = sharhElement?.textContent?.trim();

  if (!sharh) {
    throw new Error('عُثر على الحديث، لكن لم يُعثر على نص شرحه في صفحة الدرر السنية');
  }

  return {
    hadith,
    rawi,
    mohdith,
    book,
    numberOrPage,
    grade,
    takhrij,
    hasSharhMetadata: true,
    sharhMetadata: {
      id: sharhId,
      isContainSharh: true,
      urlToGetSharhById: `/v1/site/sharh/${sharhId}`,
      sharh,
    },
  };
};

class SharhSearchController {
  getOneSharhByIdUsingSiteDorar = catchAsync(async (req, res, next) => {
    const sharhId = req.params.id;
    if (!sharhId) return next(new Error('Id of sharh is required'));

    const url = `https://www.dorar.net/hadith/sharh/${encodeURIComponent(sharhId)}`;

    if (cache.has(url)) {
      return sendSuccess(res, 200, cache.get(url), { isCached: true });
    }

    const result = await getSharhById(sharhId);
    cache.set(url, result);
    return sendSuccess(res, 200, result, { isCached: false });
  });

  getOneSharhByTextUsingSiteDorar = catchAsync(async (req, res, next) => {
    const text = req.params.text;
    if (!text) return next(new Error('Text of sharh is required'));

    const searchUrl = new URL('https://www.dorar.net/hadith/search');
    searchUrl.searchParams.set('q', text);
    if (req.tab === 'specialist') searchUrl.searchParams.set('all', '');

    const url = searchUrl.toString();

    if (cache.has(url)) {
      return sendSuccess(res, 200, cache.get(url), {
        specialist: req.isForSpecialist,
        isCached: true,
      });
    }

    const response = await nodeFetch(url);
    if (!response.ok) {
      return next(
        new Error(`تعذر البحث عن الحديث في الدرر السنية (HTTP ${response.status})`),
      );
    }

    const html = decode(await response.text());
    const document = parseHTML(html).document;
    const resultsTab = document.querySelector(`#${req.tab}`);
    const resultLink =
      resultsTab?.querySelector('a[xplain]') ||
      document.querySelector('a[xplain]');
    const sharhId = resultLink?.getAttribute('xplain');

    if (!sharhId) {
      return next(
        new Error(
          'لم يعثر موقع الدرر السنية على شرح لهذا النص. قد لا توجد نتيجة مطابقة أو تغيّرت بنية صفحة البحث.',
        ),
      );
    }

    const result = await getSharhById(sharhId);
    cache.set(url, result);

    return sendSuccess(res, 200, result, {
      specialist: req.isForSpecialist,
      isCached: false,
    });
  });

  getAllSharhUsingSiteDorar = catchAsync(async (req, res, next) => {
    const query = req._parsedUrl.query?.replace('value=', 'q=') || '';
    const url = `https://www.dorar.net/hadith/search?${query}${
      req.tab === 'specialist' ? '&all' : ''
    }`;

    if (cache.has(url)) {
      return sendSuccess(res, 200, cache.get(url), {
        ...cache.get(`metadata:${url}`),
        isCached: true,
      });
    }

    const response = await nodeFetch(url);
    if (!response.ok) {
      return next(
        new Error(`تعذر البحث عن الشروح في الدرر السنية (HTTP ${response.status})`),
      );
    }

    const html = decode(await response.text());
    const doc = parseHTML(html).document;
    const resultItems = doc.querySelectorAll(`#${req.tab} .border-bottom`);

    const sharhIds = Array.from(resultItems)
      .map((info) => info.querySelector('a[xplain]')?.getAttribute('xplain'))
      .filter(Boolean);

    const result = await Promise.all(sharhIds.map((id) => getSharhById(id)));
    cache.set(url, result);

    const metadata = {
      length: result.length,
      page: req.query.page,
      removeHTML: req.isRemoveHTML,
      specialist: req.isForSpecialist,
    };

    cache.set(`metadata:${url}`, metadata);

    return sendSuccess(res, 200, result, {
      ...metadata,
      isCached: false,
    });
  });
}

module.exports = new SharhSearchController();
