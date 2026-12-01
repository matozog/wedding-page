# Zadania / uwagi

## Do zrobienia

- [ ] **7. Scalanie konta anonimowego z istniejącym kontem Google**
  - Teraz „Połącz z kontem Google” działa tylko dla **nowego** konta Google: to samo konto, wpisy zostają, nazwa z Google.
  - Gdy konto Google ma już własne konto w aplikacji, Supabase zwraca `identity_already_exists` i pokazujemy tylko komunikat, a gość zostaje przy pseudonimie.
  - Cel: przenieść dane gościa (pozycje listy zakupów, zdjęcia, wydatki, gości, członkostwa) na istniejące konto Google i usunąć konto anonimowe.
  - Szkic: jednorazowy token tworzony w sesji anonimowej, potem logowanie Google, potem RPC `merge_anonymous_account(token)` (szczegóły: `docs/plans/shopping-list-fixes.md`, sekcja 5b).
  - Do ustalenia:
    - to samo wydarzenie na obu kontach: która rola zostaje (propozycja: wyższa);
    - limit 50 pozycji listy na osobę po scaleniu;
    - pliki zdjęć w storage ze ścieżką zawierającą `user_id` i polityki storage;
    - co pokazać, gdy scalanie się nie uda (konto anonimowe ma zostać nienaruszone);
    - potwierdzenia obecności (pkt 11): przenieść `attendance_requests` i przypisanie `guests.user_id` (unikalne w wydarzeniu - gdy oba konta są przypisane do różnych gości, które przypisanie zostaje?).

- [ ] **8. Wysyłka e-maili do gości (zaproszenia, przypomnienia)**
  - Zrobiony tylko etap 1: pole e-mail gościa (edycja, wyszukiwarka, filtr). Szczegóły kolejnych etapów: `docs/plans/guest-email-notifications.md`.
  - Etap 2 – ręczna wysyłka: widok „Wiadomości” dla ADMIN-a (temat, treść ze zmiennymi, wybór odbiorców, podgląd maila, historia i statusy doręczeń), tabele `email_messages` / `email_deliveries`, funkcja wysyłająca, dobowy limit wysyłek.
  - Etap 3 – automatyczne przypomnienia (np. 7 dni i 1 dzień przed, `pg_cron`), wypisanie się z przypomnień.
  - Etap 4 (opcjonalnie) – osobiste linki zamiast wspólnego kodu; zmienia model dostępu, wymaga osobnego planu i przeglądu bezpieczeństwa. Samodzielne potwierdzanie obecności jest już zrobione bez osobistych linków (pkt 11: zgłoszenie po wejściu kodem, admin przypisuje je do gościa) - osobisty link mógłby od razu wskazywać gościa i pominąć akceptację.
  - Do ustalenia (przed etapem 2):
    - gdzie działa wysyłka: Supabase Edge Function czy Cloudflare Worker;
    - dostawca poczty (Resend / Brevo / Postmark), najlepiej z serwerami w UE albo umową powierzenia (RODO);
    - domena nadawcy i wpisy SPF / DKIM / DMARC w DNS (po stronie użytkownika);
    - jeden mail na rodzinę z tym samym adresem;
    - czyszczenie adresów i historii doręczeń po wydarzeniu.

- [ ] **9. Pełna kopia zapasowa wydarzenia (pozostałość z pkt 5)**
  - Teraz są osobne pliki: goście (XLSX) i plan stołów (JSON).
  - Brakuje:
    - pełnej kopii wydarzenia w jednym pliku (goście + stoły + ustawienia i treści strony);
    - automatycznej kopii cyklicznej, poza ręcznym eksportem.
  - Do ustalenia: czy pełną kopię da się przywrócić (i co wtedy z istniejącymi danymi), gdzie trzymać kopie automatyczne i jak długo (dane osobowe gości – RODO).

- [ ] **10. Podgląd całej strony / podgląd obok formularza (pozostałość z pkt 6)**
  - Teraz „Podgląd” pokazuje tylko edytowaną sekcję w oknie modalnym.
  - Możliwe rozszerzenia:
    - podgląd całej strony z przewinięciem do edytowanej sekcji;
    - na szerokich ekranach podgląd obok formularza (podział ekranu), odświeżany na bieżąco;
    - podgląd całej strony przy zmianie motywu (pkt 2).
  - Komponent ramki podglądu (`PreviewFrame`) da się użyć ponownie.

## Zrobione

- [x] **12. Ukryta lista zakupów - bez kafelka w zarządzaniu**
  - Zrobione (commit `1f8cd24`, na lokalnym `em`): gdy sekcja „Lista zakupów” jest ukryta, kafelka nie ma w „Zarządzaniu” (dla wszystkich, także ADMIN-a), a wejście na `/management/shopping` przekierowuje do „Zarządzania”. Gdy podsumowanie się nie wczyta, kafelek zostaje jako link.
  - Baza bez zmian: organizator nadal może dodawać przy ukrytej sekcji, ale UI nie daje już do tego drogi (żeby przygotować listę, trzeba włączyć sekcję).
  - Nie zrobione (świadomie): ta sama zasada dla innych kafelków („Potwierdzenia”, „Plan sali”).

- [x] **13. Zakończone wydarzenie - lista zakupów tylko do podglądu**
  - Zrobione (commit `1f8cd24`, na lokalnym `em`): po „Zakończ wydarzenie” nikt (gość, EDITOR, ADMIN, super admin) nie dodaje, nie edytuje, nie usuwa pozycji ani się nie przypisuje; na stronie i w panelu informacja „tylko do podglądu”, bez przycisków. Po ponownym otwarciu edycja wraca. Wyjście z wydarzenia nadal zwalnia przypisania.
  - Zasada dla przyszłych sekcji edytowanych przez gości: w bazie `is_event_closed()` w helperze dostępu / RPC sekcji, w UI prop `readOnly` z `page.event.closed_at` (opis w migracji `20261201130000_closed_event_read_only`).
  - Teksty przy „Zakończ wydarzenie” i w podglądzie sekcji zaktualizowane; test `19_closed_event_read_only`.
  - **Do wdrożenia**: `db push --linked` z migracją `20261201130000_closed_event_read_only` (razem z migracjami z pkt 11 i 3), potem `git push origin em`.
  - Do ustalenia: galeria zdjęć - czy blokować dodawanie zdjęć po zakończeniu (teraz działa, zdjęcia zwykle spływają po weselu).

- [x] **11. Potwierdzanie obecności przez gości, kolejność sekcji, zakończenie wydarzenia**
  - Zrobione (commity `332344d` i `0d70b43`, na lokalnym `em`):
    - kolejność sekcji strony: przyciski ↑/↓ w „Sekcjach strony” (ADMIN wydarzenia i super admin), strona i menu w zapisanej kolejności, stopka zawsze na końcu; `event_sections.position`, RPC `set_event_section_order`;
    - sekcja „Potwierdzenie obecności” (domyślnie ukryta, przed „Dojazdem”): przycisk „Potwierdź obecność”, potem stan „Czeka na potwierdzenie” z wycofaniem zgłoszenia; potwierdzać może każdy członek wydarzenia (pseudonim, Google) i super admin;
    - zakładka „Potwierdzenia” w zarządzaniu (ADMIN; EDITOR tylko podgląd): Oczekujące / Przypisane / Wycofane, przypisanie jednym kliknięciem (podpowiedź po imieniu i nazwisku) albo wybór z wyszukiwarką, opcjonalnie „Pewna obecność” dla reszty grupy, odpinanie, odrzucanie; na liście gości dopisek „potwierdził(a) na stronie”;
    - po przypisaniu sekcja znika, w nagłówku plakietka ✓ z oknem szczegółów i „Wycofaj potwierdzenie” (odpina gościa, „Pewna obecność” wraca na „Nieustalone”, admin widzi to w „Wycofane”);
    - „Zakończ wydarzenie” w ustawieniach ogólnych (tylko ręcznie, można cofnąć): bez nowych zgłoszeń i wycofań, plakietka zostaje;
    - baza: `attendance_requests`, `guests.user_id` tylko na podstawie zgłoszenia, `events.closed_at`, wyjście z wydarzenia usuwa zgłoszenie i przypisanie; testy `17_section_order`, `18_attendance_requests`.
  - **Do wdrożenia**: `db push --linked` z migracjami `20261201110000_section_order`, `20261201120000_attendance_section_enum`, `20261201120050_event_closing`, `20261201120100_attendance_requests` (po migracji z pkt 3), potem `git push origin em`.
  - Nie zrobione (świadomie): zgłaszanie nieobecności („Nie dam rady”), zmiany statusu na żywo (gość widzi je po odświeżeniu lub powrocie do karty), automatyczne zamykanie wydarzenia po dacie.

- [x] **3. Współbieżność – kilka osób edytuje w tym samym czasie**
  - Przemyśleć, co się dzieje, gdy kilka osób (np. para młoda, organizator, admin) pracuje na tych samych danych naraz. Priorytet: tabela gości i edycja gości; plan stołów - najpierw ocenić, czy warto.
  - Analiza (30.11): problemem nie są edycje w tej samej sekundzie, tylko **nieaktualne dane**: karta otwarta od godzin, stary plik XLSX, stara wersja robocza planu. Wcześniej ostatni zapis wygrywał po cichu (cały rekord gościa, cały import, cały układ sali).
  - Zrobione (commit `1fa18ad`, na lokalnym `em`):
    - gość: kolumna `details_updated_at` (zmienia się tylko przy zmianie pól z formularza, usadzenie jej nie rusza); zapis ze starszej wersji odrzucony z komunikatem „Ktoś zmienił tego gościa w międzyczasie…”, lista się odświeża;
    - import XLSX: podgląd pokazuje gości zmienionych w aplikacji po dacie eksportu pliku i domyślnie ich pomija (checkbox „Nadpisz także tych gości”); zmiana między podglądem a importem wycofuje cały import;
    - plan stołów: `seating_rooms.layout_version`; zapis ze starej wersji odrzucony, do wyboru „Wczytaj aktualny” albo „Nadpisz”; publikacja nie zmienia wersji;
    - lista gości odświeża się po cichu po powrocie do karty (nie w trakcie edycji wiersza).
  - Nie zrobione (świadomie): grupy gości (ostatni zapis wygrywa), informacja, kto ostatnio zmienił, zmiany na żywo (realtime).
  - **Do wdrożenia**: najpierw `db push --linked` z migracją `20261201100000_concurrency_checks`, potem `git push origin em` (razem z pkt 11).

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
    - nie zrobione: pełny backup wydarzenia w jednym pliku i automatyczny backup cykliczny (przeniesione do pkt 9).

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
    - nie zrobione: podgląd całej strony i podgląd obok formularza (podział ekranu) na szerokich ekranach (przeniesione do pkt 10).
