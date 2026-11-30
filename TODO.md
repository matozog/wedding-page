# Zadania / uwagi

## Do zrobienia

- [ ] **3. Współbieżność – kilka osób edytuje w tym samym czasie (do analizy)**
  - Przemyśleć, co się dzieje, gdy kilka osób (np. para młoda, organizator, admin) pracuje na tych samych danych naraz.
  - Priorytet: **tabela gości i edycja gości**. Tu ryzyko konfliktów jest największe.
  - Plan stołów: niekoniecznie potrzebne, najpierw ocenić, czy warto.
  - Do ustalenia:
    - skala problemu: jak często ktoś faktycznie edytuje równolegle;
    - zachowanie przy konflikcie: ostatni zapis wygrywa, ostrzeżenie „dane zmieniły się w międzyczasie” (optimistic locking, np. kolumna `version`/`updated_at`) czy blokada rekordu na czas edycji;
    - poziom szczegółowości: cały gość, pojedyncze pole czy cała lista;
    - czy pokazywać zmiany innych na żywo (odświeżanie, polling, WebSocket/Durable Objects), czy wystarczy wykryć konflikt przy zapisie;
    - informacja, kto aktualnie edytuje / kto ostatnio zmienił rekord;
    - masowe operacje (import, usuwanie wielu gości) a równoległe edycje pojedynczych rekordów.

- [ ] **7. Scalanie konta anonimowego z istniejącym kontem Google**
  - Teraz „Połącz z kontem Google” działa tylko dla **nowego** konta Google: to samo konto, wpisy zostają, nazwa z Google.
  - Gdy konto Google ma już własne konto w aplikacji, Supabase zwraca `identity_already_exists` i pokazujemy tylko komunikat, a gość zostaje przy pseudonimie.
  - Cel: przenieść dane gościa (pozycje listy zakupów, zdjęcia, wydatki, gości, członkostwa) na istniejące konto Google i usunąć konto anonimowe.
  - Szkic: jednorazowy token tworzony w sesji anonimowej, potem logowanie Google, potem RPC `merge_anonymous_account(token)` (szczegóły: `docs/plans/shopping-list-fixes.md`, sekcja 5b).
  - Do ustalenia:
    - to samo wydarzenie na obu kontach: która rola zostaje (propozycja: wyższa);
    - limit 50 pozycji listy na osobę po scaleniu;
    - pliki zdjęć w storage ze ścieżką zawierającą `user_id` i polityki storage;
    - co pokazać, gdy scalanie się nie uda (konto anonimowe ma zostać nienaruszone).

## Zrobione

- [x] **1. Nawigacja super admina do edycji wydarzeń**
  - W panelu zarządzania super admin powinien mieć bezpośrednie przejście do edycji wydarzenia (teraz musi przeklikiwać się przez 2 strony).
  - Będąc w wydarzeniu, powinien mieć opcję przejścia do konfiguracji tego wydarzenia bez wracania przez zakładkę „Wydarzenia”.
  - Zrobione na gałęzi `claude/event-admin-config` (zmergowane do `em`):
    - „Wejdź” na liście wydarzeń prowadzi na stronę wydarzenia; ikona ⚙ „Konfiguracja strony” zostaje;
    - super admin ma w nagłówku zarządzania przycisk „Wydarzenia” (lista wydarzeń);
    - ADMIN wydarzenia konfiguruje je sam: kafelek „Konfiguracja strony” w zarządzaniu (`/management/config`), cała konfiguracja (nazwa, data, kod dostępu, udostępnianie, motyw, sekcje, zdjęcia); EDITOR jej nie widzi, baza go odrzuca (migracja `20261130100000_event_admin_config`).

- [x] **4. Przejście z panelu wydarzeń na publiczną stronę wydarzenia**
  - Teraz przycisk „Wejdź” na liście wydarzeń otwiera panel admina wydarzenia, a nie stronę, którą widzą goście.
  - Dodać osobny przycisk, np. „Zobacz stronę” / „Otwórz stronę”, prowadzący prosto na publiczną stronę wydarzenia.
  - Powiązane z pkt 1 (nawigacja w panelu). Warto zaprojektować razem.
  - Do ustalenia:
    - czy otwierać w nowej karcie;
    - czy przycisk ma być też w panelu admina samego wydarzenia (szybki podgląd strony);
    - czy nazwę „Wejdź” zmienić na bardziej jednoznaczną (np. „Zarządzaj”);
    - co pokazać, gdy strona nie jest jeszcze opublikowana albo jest chroniona hasłem.
  - Rozwiązane razem z pkt 1: „Wejdź” otwiera stronę wydarzenia, a zarządzanie jest z niej w menu. Osobny przycisk „Zarządzaj” na liście uznany za niepotrzebny.

- [x] **5. Eksport danych / kopie zapasowe**
  - **Goście → XLSX**: na pewno potrzebne. Daje też wygodną pracę w Excelu, druk i przekazanie listy np. sali.
  - **Plan stołów → JSON**: kopia zapasowa „na wszelki wypadek”.
  - Do ustalenia:
    - które kolumny w XLSX (imię, nazwisko, status RSVP, stolik, dieta, osoba towarzysząca, uwagi itd.) i czy eksportować widok po filtrach, czy zawsze całość;
    - czy JSON planu stołów ma dać się z powrotem **zaimportować** (przywrócenie backupu), bo inaczej to tylko podgląd;
    - format JSON: wersja schematu, ID wydarzenia, data eksportu, żeby import był bezpieczny;
    - może pełny backup wydarzenia w jednym pliku (goście + stoły + ustawienia)?
    - kto może eksportować (super admin, admin wydarzenia, para młoda) – to dane osobowe gości (RODO);
    - opcjonalnie automatyczny backup cykliczny, poza ręcznym eksportem.
  - Zrobione (gałąź `em`):
    - goście → XLSX: eksport (wszyscy albo widok po filtrach, pusty szablon) i import (wiersz z ID aktualizuje, bez ID dodaje, nic nie usuwa; podgląd zmian i błędów przed zapisem, jedna transakcja - RPC `import_guests`); tylko ADMIN, ograniczenie w UI;
    - plan stołów → JSON: kopia i przywrócenie z podglądem (RPC `import_seating_plan`), plik z innego wydarzenia przenosi sam układ; ADMIN i EDITOR;
    - nocleg, transport i notatki gościa: edycja, lista gości, wyszukiwarka i XLSX;
    - nie zrobione: pełny backup wydarzenia w jednym pliku i automatyczny backup cykliczny.

- [x] **2. Własne kolory w edycji motywu (theme)**
  - Obecnie można wybrać tylko predefiniowane zestawy kolorów, a chcę też móc ustawić własne.
  - Do ustalenia:
    - które kolory można edytować (np. główny, akcent, tło, tekst);
    - czy predefiniowany zestaw ma być punktem wyjścia, który potem się modyfikuje;
    - podgląd na żywo i przycisk „przywróć domyślne”;
    - ostrzeżenie przy zbyt słabym kontraście tekstu z tłem.
  - Zrobione wcześniej (commit `90a6c5f`, ekran motywu w konfiguracji wydarzenia):
    - zestaw jest punktem wyjścia, można nadpisać 5 kolorów: tło, tekst, kolor główny, drugorzędny, akcent; karty, obramowania i tekst na przyciskach są wyliczane;
    - podgląd na żywo, przycisk „Przywróć domyślne kolory”, ostrzeżenie o kontraście poniżej 4,5:1 (WCAG AA).

- [x] **6. Podgląd strony podczas edycji sekcji**
  - Przy edycji sekcji strony wydarzenia brakuje podglądu efektu. Teraz trzeba przełączać się na stronę i sprawdzać.
  - Pomysł: podgląd w oknie modalnym (duże okno, żeby sekcja się zmieściła), otwierany przyciskiem „Podgląd” przy edytowanej sekcji.
  - Powiązane z pkt 2 (własne kolory motywu, tam też przyda się podgląd na żywo) i pkt 4 (przejście na publiczną stronę).
  - Do ustalenia:
    - podgląd tylko edytowanej sekcji czy całej strony z przewinięciem do niej;
    - czy pokazywać **niezapisane** zmiany (podgląd przed zapisem), czy dopiero po zapisie;
    - przełącznik widoku telefon / desktop (goście wejdą głównie z telefonów);
    - alternatywa: podgląd obok formularza (podział ekranu) zamiast modala na szerokich ekranach.
  - Zrobione (gałąź `claude/section-preview`, zmergowane do `em`):
    - przycisk „Podgląd” obok „Zapisz” w każdym edytorze sekcji, okno z edytowaną sekcją w motywie wydarzenia;
    - podgląd pokazuje niezapisane wartości formularza (to samo mapowanie co przy zapisie), nic nie zapisuje;
    - przełącznik Telefon (390 px) / Komputer (1280 px, przeskalowany); ramka iframe, więc breakpointy działają naprawdę;
    - informacja, gdy sekcja jest ukryta albo bez treści; galeria i lista zakupów - pusty stan (treść dodają goście); plan sali - prawdziwy plan z bazy (tylko odczyt);
    - nie zrobione: podgląd całej strony i podgląd obok formularza (podział ekranu) na szerokich ekranach.
