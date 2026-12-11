import 'package:html/dom.dart' as dom;
import 'package:html/parser.dart' as html_parser;
import 'package:http/http.dart' as http;

/// Extracted article ready for sentence-by-sentence TTS playback (000094).
class ExtractedArticle {
  const ExtractedArticle({
    required this.title,
    required this.paragraphs,
    required this.sentences,
    this.sourceUrl,
  });

  final String title;
  final List<String> paragraphs;
  final List<String> sentences;
  final String? sourceUrl;
}

/// Core Dart port of extension/lib/textkit.js extraction, sentence splitting,
/// and key spoken-form normalizations (000094; full parity tracked in 000096).
class TextExtractor {
  static const int minParagraphChars = 20;
  static const double maxLinkShare = 0.5;
  static const int maxChunkChars = 420;

  static const Set<String> _skipTags = {
    'script', 'style', 'noscript', 'template', 'head', 'title', 'svg', 'canvas',
    'iframe', 'object', 'embed', 'video', 'audio', 'map', 'math',
    'nav', 'aside', 'form', 'button', 'select', 'option', 'input', 'textarea',
    'label', 'dialog', 'menu', 'mdn-code-example',
  };

  static const Set<String> _skipRoles = {
    'navigation', 'banner', 'contentinfo', 'complementary', 'search', 'menu',
    'menubar', 'toolbar', 'dialog', 'alertdialog', 'tablist', 'button',
    'tooltip', 'status',
  };

  static const Set<String> _breaks = {
    'address', 'article', 'blockquote', 'br', 'center', 'dd', 'details', 'div',
    'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3',
    'h4', 'h5', 'h6', 'header', 'hr', 'li', 'main', 'ol', 'p', 'pre', 'section',
    'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul',
  };

  static const Set<String> _abbreviations = {
    'mr', 'mrs', 'ms', 'dr', 'prof', 'sr', 'jr', 'st', 'mt', 'ft', 'rev', 'gen',
    'col', 'lt', 'sgt', 'capt', 'cmdr', 'gov', 'sen', 'rep', 'pres', 'hon',
    'vs', 'etc', 'no', 'nos', 'vol', 'fig', 'figs', 'approx', 'dept', 'est',
    'inc', 'ltd', 'co', 'corp', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'aug',
    'sep', 'sept', 'oct', 'nov', 'dec', 'e.g', 'i.e', 'cf', 'al', 'ca', 'op',
  };

  static final RegExp _srOnlyClass = RegExp(
    r'(?:^|\s)(?:sr-only|visually-hidden|screen-reader-text)(?:\s|$)',
    caseSensitive: false,
  );
  static final RegExp _codePreClass = RegExp(
    r'(?:^|\s)(?:brush:|language-|hljs(?:\s|$))',
    caseSensitive: false,
  );
  static final RegExp _codeWrapperClass = RegExp(
    r'(?:^|\s)(?:highlight|codehilite|sourceCode)(?:\s|$)',
    caseSensitive: false,
  );
  static final RegExp _bracketed = RegExp(r'^\[[^\[\]]{1,40}\]$');
  static final RegExp _headingTag = RegExp(r'^h([1-6])$');
  static final RegExp _whitespace = RegExp(r'\s+');
  static final RegExp _urlInText = RegExp(
    r'\bhttps?://\S+|\bwww\.\S+\.\S+',
    caseSensitive: false,
  );
  static final RegExp _sentenceBreak = RegExp(
    r'([.!?]+["\x27”’)\]]*)\s+(?=["\x27“‘(\[¿¡]?[A-Z0-9\u00C0-\u024F])|([。！？।]+[」』）》”’"\x27]*)\s*(?=\S)',
  );

  /// Fetches a web page over HTTP(S) and extracts clean paragraphs & sentences.
  static Future<ExtractedArticle> fetchAndExtract(
    String rawUrl, {
    http.Client? client,
  }) async {
    final normalized = rawUrl.trim().contains('://')
        ? rawUrl.trim()
        : 'https://${rawUrl.trim()}';
    final uri = Uri.parse(normalized);
    final httpClient = client ?? http.Client();
    try {
      final response = await httpClient.get(
        uri,
        headers: const {
          'User-Agent': 'Mozilla/5.0 (compatible; KuzgunMobile/0.1)',
          'Accept': 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
        },
      );
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw Exception('HTTP ${response.statusCode} while fetching $uri');
      }
      final contentType = response.headers['content-type'] ?? '';
      if (contentType.startsWith('text/plain')) {
        return extractPlainText(response.body, title: uri.host, sourceUrl: uri.toString());
      }
      return extractHtml(response.body, sourceUrl: uri.toString());
    } finally {
      if (client == null) httpClient.close();
    }
  }

  /// Extracts readable text from pasted plain text.
  static ExtractedArticle extractPlainText(
    String text, {
    String title = 'Pasted text',
    String? sourceUrl,
  }) {
    final paragraphs = text
        .split(RegExp(r'\n\s*\n'))
        .map((p) => p.replaceAll(_whitespace, ' ').trim())
        .where((p) => p.isNotEmpty)
        .toList();
    final sentences = buildSentences(paragraphs);
    return ExtractedArticle(
      title: title,
      paragraphs: paragraphs,
      sentences: sentences,
      sourceUrl: sourceUrl,
    );
  }

  /// Extracts clean article prose and sentence chunks from HTML markup.
  static ExtractedArticle extractHtml(String html, {String? sourceUrl}) {
    final doc = html_parser.parse(html);
    final memo = <dom.Element, bool>{};

    bool isSkipped(dom.Element? el) {
      if (el == null) return false;
      return memo.putIfAbsent(el, () => _skippedHere(el) || isSkipped(el.parent));
    }

    final root = _chooseRoot(doc, isSkipped);
    final paragraphs = _extractParagraphs(root, isSkipped);
    final sentences = buildSentences(paragraphs);
    final docTitle = doc.querySelector('title')?.text.replaceAll(_whitespace, ' ').trim();
    final title = (paragraphs.isNotEmpty && paragraphs.first.length <= 120)
        ? paragraphs.first
        : (docTitle != null && docTitle.isNotEmpty ? docTitle : (sourceUrl ?? 'Article'));

    return ExtractedArticle(
      title: title,
      paragraphs: paragraphs,
      sentences: sentences,
      sourceUrl: sourceUrl,
    );
  }

  static bool _skippedHere(dom.Element el) {
    final tag = el.localName ?? '';
    if (_skipTags.contains(tag)) return true;
    final role = el.attributes['role'];
    if (role != null && _skipRoles.contains(role)) return true;
    if (el.attributes.containsKey('hidden') || el.attributes['aria-hidden'] == 'true') {
      return true;
    }
    final cls = el.attributes['class'] ?? '';
    if (_srOnlyClass.hasMatch(cls)) return true;
    final style = el.attributes['style'] ?? '';
    if (RegExp(r'display\s*:\s*none|visibility\s*:\s*hidden', caseSensitive: false).hasMatch(style)) {
      return true;
    }
    if (tag == 'header' && !_hasAncestor(el.parent, const {'article', 'main'})) {
      return true;
    }
    if (tag == 'footer' && !_hasAncestor(el.parent, const {'article'})) {
      return true;
    }
    if (tag == 'table' && el.querySelector('caption, thead, th') != null) {
      return true;
    }
    if (tag == 'pre' &&
        (el.querySelector('code, .token') != null ||
            _codePreClass.hasMatch(cls) ||
            _codeWrapperClass.hasMatch(el.parent?.attributes['class'] ?? ''))) {
      return true;
    }
    if (tag == 'sup' && _isCitationMarker(el)) return true;
    if (_isBracketedControl(el)) return true;
    return false;
  }

  static bool _hasAncestor(dom.Element? el, Set<String> tags) {
    var cur = el;
    while (cur != null) {
      if (tags.contains(cur.localName) || cur.attributes['role'] == 'main') return true;
      cur = cur.parent;
    }
    return false;
  }

  static bool _isCitationMarker(dom.Element el) {
    final text = el.text.replaceAll(_whitespace, ' ').trim();
    if (text.isEmpty) return false;
    if (_bracketed.hasMatch(text)) return true;
    final links = el.querySelectorAll('a');
    return links.isNotEmpty &&
        text.length <= 4 &&
        links.every((a) => (a.attributes['href'] ?? '').startsWith('#'));
  }

  static bool _isBracketedControl(dom.Element el) {
    const inline = {'span', 'small', 'b', 'i', 'em', 'strong', 'font'};
    if (!inline.contains(el.localName) || el.children.length > 4) return false;
    final text = el.text.replaceAll(_whitespace, ' ').trim();
    if (!_bracketed.hasMatch(text)) return false;
    final links = el.querySelectorAll('a');
    if (links.isEmpty) return false;
    final linked = links.fold<int>(0, (sum, a) => sum + a.text.trim().length);
    return linked >= text.length - 2;
  }

  static dom.Element _chooseRoot(
    dom.Document doc,
    bool Function(dom.Element?) isSkipped,
  ) {
    final weight = <dom.Element, int>{};
    int measure(dom.Node node, bool inLink) {
      if (node is dom.Text) {
        return inLink ? 0 : node.text.replaceAll(_whitespace, '').length;
      }
      if (node is! dom.Element || isSkipped(node)) return 0;
      var total = 0;
      final link = inLink || node.localName == 'a';
      for (final child in node.nodes) {
        total += measure(child, link);
      }
      weight[node] = total;
      return total;
    }

    final marked = doc.querySelector('main, [role="main"]');
    final hasMain = marked != null && !isSkipped(marked);
    final root = hasMain ? marked : (doc.body ?? doc.documentElement!);
    measure(root, false);

    // Narrow to a single dominant <article> when it holds >= 50% of the
    // non-link text and does not leave a visible <h1> outside it (000093).
    final articles = root.querySelectorAll('article').where((a) => !isSkipped(a)).toList();
    if (articles.length == 1 &&
        (weight[articles.first] ?? 0) >= (weight[root] ?? 0) * 0.5) {
      final h1 = root.querySelector('h1');
      if (h1 == null || isSkipped(h1) || _contains(articles.first, h1)) {
        return articles.first;
      }
    }
    return root;
  }

  static bool _contains(dom.Element container, dom.Element target) {
    dom.Element? cur = target;
    while (cur != null) {
      if (identical(cur, container)) return true;
      cur = cur.parent;
    }
    return false;
  }

  static List<String> _extractParagraphs(
    dom.Element root,
    bool Function(dom.Element?) isSkipped,
  ) {
    final paragraphs = <String>[];
    final pendingHeadings = <({int level, String text})>[];
    final parts = <String>[];
    var linkChars = 0;
    var headingLevel = 0;
    var inListItem = false;

    void flush() {
      final text = parts.join().replaceAll(_whitespace, ' ').trim();
      if (text.isNotEmpty && _worthReading(text, linkChars, headingLevel > 0, inListItem)) {
        if (headingLevel > 0) {
          while (pendingHeadings.isNotEmpty &&
              pendingHeadings.last.level >= headingLevel) {
            pendingHeadings.removeLast();
          }
          pendingHeadings.add((level: headingLevel, text: text));
        } else {
          for (final h in pendingHeadings) {
            paragraphs.add(h.text);
          }
          pendingHeadings.clear();
          paragraphs.add(text);
        }
      }
      parts.clear();
      linkChars = 0;
    }

    void walk(dom.Element node, bool inLink, bool inProseList) {
      for (final child in node.nodes) {
        if (child is dom.Text) {
          parts.add(child.text);
          if (inLink) linkChars += child.text.replaceAll(_whitespace, '').length;
        } else if (child is dom.Element && !isSkipped(child)) {
          final tag = child.localName ?? '';
          final breaks = _breaks.contains(tag);
          if (breaks) flush();
          final outerHeading = headingLevel;
          final outerListItem = inListItem;
          final hMatch = _headingTag.firstMatch(tag);
          if (hMatch != null) headingLevel = int.parse(hMatch.group(1)!);
          if (tag == 'li') {
            inListItem = inProseList;
          } else if (breaks) {
            inListItem = tag == 'p' && node.localName == 'li' && inListItem;
          }
          final childProseList = (tag == 'ul' || tag == 'ol')
              ? !_isLinkList(child, isSkipped)
              : inProseList;
          walk(child, inLink || tag == 'a', childProseList);
          if (breaks) flush();
          headingLevel = outerHeading;
          inListItem = outerListItem;
        }
      }
    }

    final rootProseList = (root.localName == 'ul' || root.localName == 'ol') &&
        !_isLinkList(root, isSkipped);
    if (!isSkipped(root)) walk(root, false, rootProseList);
    flush();

    if (paragraphs.isEmpty && pendingHeadings.isNotEmpty) {
      for (final h in pendingHeadings) {
        paragraphs.add(h.text);
      }
    }
    return paragraphs;
  }

  static bool _isLinkList(
    dom.Element list,
    bool Function(dom.Element?) isSkipped,
  ) {
    var items = 0;
    var linkItems = 0;
    for (final child in list.children) {
      if (child.localName != 'li' || isSkipped(child)) continue;
      var solid = 0;
      var link = 0;
      void count(dom.Node node, bool inLink) {
        if (node is dom.Text) {
          final n = node.text.replaceAll(_whitespace, '').length;
          solid += n;
          if (inLink) link += n;
        } else if (node is dom.Element &&
            node.localName != 'ul' &&
            node.localName != 'ol' &&
            !isSkipped(node)) {
          final a = inLink || node.localName == 'a';
          for (final c in node.nodes) {
            count(c, a);
          }
        }
      }
      count(child, false);
      if (solid == 0) continue;
      items++;
      if (link > solid * maxLinkShare) linkItems++;
    }
    return items > 0 && linkItems > items * maxLinkShare;
  }

  static bool _worthReading(
    String text,
    int linkChars,
    bool heading,
    bool listItem,
  ) {
    if (!RegExp(r'[\p{L}\p{N}]', unicode: true).hasMatch(text)) return false;
    final solid = text.replaceAll(_whitespace, '').length;
    if (linkChars > solid * maxLinkShare) return false;
    return heading ||
        listItem ||
        text.length > minParagraphChars ||
        RegExp(r'[.!?…。！？।]["\x27”’)\]」』）》]*$').hasMatch(text);
  }

  /// Splits paragraphs into synthesis-friendly sentences, skipping bare URLs.
  static List<String> buildSentences(List<String> paragraphs) {
    final out = <String>[];
    for (final paragraph in paragraphs) {
      for (final piece in _splitAroundUrls(paragraph)) {
        for (final sentence in splitIntoSentences(piece)) {
          if (sentence.length <= maxChunkChars) {
            out.add(sentence);
          } else {
            out.addAll(_splitLongSentence(sentence));
          }
        }
      }
    }
    return out;
  }

  static List<String> _splitAroundUrls(String text) {
    final pieces = <String>[];
    var cursor = 0;
    void keep(String piece) {
      final trimmed = piece.trim();
      if (trimmed.isNotEmpty &&
          RegExp(r'[\p{L}\p{N}]', unicode: true).hasMatch(trimmed)) {
        pieces.add(trimmed);
      }
    }

    for (final m in _urlInText.allMatches(text)) {
      keep(text.substring(cursor, m.start));
      cursor = m.end;
    }
    keep(text.substring(cursor));
    return pieces;
  }

  static List<String> splitIntoSentences(String text) {
    final sentences = <String>[];
    var start = 0;
    for (final m in _sentenceBreak.allMatches(text)) {
      final punc = m.group(1) ?? m.group(2) ?? '';
      final cut = m.start + punc.length;
      if (punc == '.' && _endsWithAbbreviation(text.substring(start, cut))) {
        continue;
      }
      final s = text.substring(start, cut).trim();
      if (s.isNotEmpty) sentences.add(s);
      start = m.end;
    }
    final tail = text.substring(start).trim();
    if (tail.isNotEmpty) sentences.add(tail);
    return sentences;
  }

  static bool _endsWithAbbreviation(String text) {
    final match = RegExp(r'([A-Za-z]+(?:\.[A-Za-z]+)*)\.$').firstMatch(text);
    if (match == null) return false;
    final word = match.group(1)!;
    return word.length == 1 || _abbreviations.contains(word.toLowerCase());
  }

  static List<String> _splitLongSentence(String sentence) {
    final out = <String>[];
    var remaining = sentence;
    while (remaining.length > maxChunkChars) {
      var cut = remaining.lastIndexOf(', ', maxChunkChars);
      if (cut < maxChunkChars ~/ 3) {
        cut = remaining.lastIndexOf(' ', maxChunkChars);
      }
      if (cut <= 0) cut = maxChunkChars;
      out.add(remaining.substring(0, cut).trim());
      remaining = remaining.substring(cut).trim();
    }
    if (remaining.isNotEmpty) out.add(remaining);
    return out;
  }

  /// Core spoken-form normalization before sending a sentence to Kokoro.
  /// Full parity with extension/lib/textkit.js is tracked in 000096.
  static String spokenForm(String text) {
    var out = text;
    // Expand common power, energy, and measurement abbreviations (000075, 000092).
    const unitMap = {
      'MW': ('megawatt', 'megawatts'),
      'kW': ('kilowatt', 'kilowatts'),
      'GW': ('gigawatt', 'gigawatts'),
      'kWh': ('kilowatt hour', 'kilowatt hours'),
      'MWh': ('megawatt hour', 'megawatt hours'),
      'GWh': ('gigawatt hour', 'gigawatt hours'),
      'cm': ('centimeter', 'centimeters'),
      'mm': ('millimeter', 'millimeters'),
      'km': ('kilometer', 'kilometers'),
      'kg': ('kilogram', 'kilograms'),
      'ms': ('millisecond', 'milliseconds'),
      'km/h': ('kilometer per hour', 'kilometers per hour'),
      'mph': ('mile per hour', 'miles per hour'),
      'Hz': ('hertz', 'hertz'),
      'kHz': ('kilohertz', 'kilohertz'),
      'MB': ('megabyte', 'megabytes'),
      'GB': ('gigabyte', 'gigabytes'),
      'TB': ('terabyte', 'terabytes'),
      'KB': ('kilobyte', 'kilobytes'),
    };
    out = out.replaceAllMapped(
      RegExp(
        r'(^|[^\w.,$€£])(\d+(?:,\d{3})*(?:\.\d+)?)([ \u00A0-]?)(km/h|kWh|MWh|GWh|kHz|mph|MW|kW|GW|cm|mm|km|kg|ms|Hz|MB|GB|TB|KB)(?![A-Za-z0-9_/])',
      ),
      (m) {
        final lead = m.group(1)!;
        final digits = m.group(2)!;
        final sep = m.group(3)!;
        final unit = m.group(4)!;
        final pair = unitMap[unit]!;
        final before = out.substring(0, m.start + lead.length);
        final describing =
            sep == '-' || RegExp(r'\b(?:a|an) $', caseSensitive: false).hasMatch(before);
        final word = (digits == '1' || describing) ? pair.$1 : pair.$2;
        return '$lead$digits${sep.isEmpty ? ' ' : sep}$word';
      },
    );
    return out;
  }
}
