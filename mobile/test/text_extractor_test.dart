import 'package:flutter_test/flutter_test.dart';
import 'package:kuzgun_mobile/services/text_extractor.dart';

void main() {
  group('TextExtractor HTML extraction', () {
    test('extracts article title and prose while skipping nav, code, citations, sr-only, and orphan headings', () {
      const html = '''
        <!doctype html>
        <html>
          <head><title>Kuzgun Dam - Wikipedia</title></head>
          <body>
            <nav><a href="/">Main page</a></nav>
            <main>
              <h2 class="sr-only">Repository navigation</h2>
              <article>
                <h1>Kuzgun Dam</h1>
                <p>The Kuzgun Dam is an embankment dam in Erzurum Province.<sup><a href="#cite_1">[1]</a></sup></p>
                <div class="highlight highlight-source-python"><pre>import torch</pre></div>
                <p>The dam has a 23 MW power station generating 36 GWh a year.</p>
                <h2>See also</h2>
                <ul>
                  <li><a href="/list">List of dams in Turkey</a></li>
                </ul>
                <h2>References</h2>
                <p>State Hydraulic Works report published in 2009.</p>
              </article>
            </main>
          </body>
        </html>
      ''';

      final article = TextExtractor.extractHtml(html);
      expect(article.title, 'Kuzgun Dam');
      expect(article.paragraphs, [
        'Kuzgun Dam',
        'The Kuzgun Dam is an embankment dam in Erzurum Province.',
        'The dam has a 23 MW power station generating 36 GWh a year.',
        'References',
        'State Hydraulic Works report published in 2009.',
      ]);
      expect(article.sentences.length, 5);
    });

    test('splits sentences cleanly while preserving abbreviations and skipping bare URLs', () {
      final sentences = TextExtractor.buildSentences([
        'Dr. Smith visited Mt. Everest in Jan. 2026. Check https://example.com/page for notes. It was 3.5 km high.',
      ]);
      expect(sentences, [
        'Dr. Smith visited Mt. Everest in Jan. 2026.',
        'Check',
        'for notes.',
        'It was 3.5 km high.',
      ]);
    });

    test('normalizes spoken forms for power, energy, data, and measurement units', () {
      expect(
        TextExtractor.spokenForm('The dam has a 23 MW power station generating 36 GWh.'),
        'The dam has a 23 megawatt power station generating 36 gigawatt hours.',
      );
      expect(
        TextExtractor.spokenForm('A 60-cm blade and 16 GB of memory at 120 km/h.'),
        'A 60-centimeter blade and 16 gigabytes of memory at 120 kilometers per hour.',
      );
    });
  });
}
