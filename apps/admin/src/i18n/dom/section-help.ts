import { defineFragment } from "../fragment.js";

export const sectionHelp = defineFragment(
  {
    "section_help.open": "Справка о разделе",
    "section_help.short": "Справка",
    "section_help.related": "Связанные разделы",
    "section_help.overview":
      "Здесь видно, что требует внимания. Откройте материалы, чтобы продолжить работу с текстом, или публикацию, чтобы проверить очередь.",
    "section_help.content":
      "Выберите материал в дереве или создайте черновик. В «Контенте» редактируются поля и блоки, во вкладке «Адрес» — путь страницы. Правки становятся видны посетителям после публикации.",
    "section_help.media":
      "Загружайте изображения и файлы, меняйте их подписи и проверяйте использование. Чтобы вставить файл, откройте редактор материала и выберите его из медиатеки.",
    "section_help.navigation":
      "Здесь редактируется меню сайта. Проверьте порядок и ссылки, затем зафиксируйте версию и используйте сценарий публикации, чтобы обновить меню на сайте.",
    "section_help.publication":
      "Выберите черновики в списке «Готово к публикации». Календарь показывает запланированные выходы, история — что уже вышло. Пакет объединяет несколько связанных изменений.",
    "section_help.search":
      "Введите запрос, чтобы найти материалы в индексе сайта. Откройте результат, чтобы перейти к материалу. Состояние индекса видно в разделе «Система».",
    "section_help.integrations":
      "Сначала подключите канал, затем укажите в «Привязках», какое событие запускает передачу. «Доставки» показывают результат и историю попыток.",
    "section_help.payments":
      "В «Провайдерах» настраивается подключение к платёжной системе. В «Платежах» видны операции, во вкладке «События» — сведения для проверки их обработки.",
    "section_help.privacy":
      "Откройте нужный ответ формы, прохождение квиза или лид из его списка либо укажите известный ID. Выберите действие и проверьте, какие копии оно затронет.",
    "section_help.forms":
      "Создайте форму и её поля. Затем выберите эту форму в блоке материала. Отправки посетителей появляются в «Ответах форм».",
    "section_help.quizzes":
      "Создайте сценарий квиза с вопросами и итогами, затем выберите его в блоке материала. Результаты посетителей доступны в «Прохождениях квизов».",
    "section_help.submissions":
      "Здесь хранятся ответы, полученные через формы. Отфильтруйте по форме и откройте отправку. Если по отправке создан лид, его можно обработать в «Лидах».",
    "section_help.quiz_runs":
      "Здесь видны прохождения квизов. Выберите нужный квиз и проверьте состояние, ответы и результат прохождения.",
    "section_help.leads":
      "Лиды — заявки, с которыми нужно работать. Проверьте источник и статус заявки. Для сведений о передаче во внешнюю систему откройте «Доставки» в интеграциях.",
    "section_help.theme":
      "Тема управляет оформлением сайта. Изменение общих настроек может повлиять на несколько страниц. Текст отдельной страницы редактируется в «Материалах».",
    "section_help.users":
      "Сотрудники входят в админку, роли определяют доступные действия. Сервисные аккаунты предназначены для агентов и интеграций. Перед выдачей прав проверьте роль и область доступа.",
    "section_help.analytics":
      "Подключите счётчик или менеджер тегов, затем проверьте состояние настройки. Параметры здесь относятся ко всему сайту.",
    "section_help.notifications":
      "Здесь настраивается отправка системных уведомлений. Личные настройки уведомлений доступны из меню аккаунта.",
    "section_help.settings":
      "В идентификации задаются общие данные сайта для темы и поисковиков. Подтверждение владения предназначено для внешних сервисов. Маршрутизация влияет на адреса сайта.",
    "section_help.skills":
      "Здесь доступны каталог и обновления пакетов для CMS. Настройки уже установленного расширения находятся в «Расширениях».",
    "section_help.audit":
      "Журнал действий показывает, кто и когда менял данные и настройки. Используйте фильтры, чтобы найти операцию и проверить её результат.",
    "section_help.system":
      "Здесь видно состояние ядра, базы, задач и индексов. При ошибке сначала проверьте состояние соответствующего сервиса.",
    "section_help.extensions":
      "Выберите установленное расширение, чтобы проверить его состояние и открыть настройки. В «Совместимости» указано, готово ли оно к работе с текущим ядром.",
    "section_help.maintenance":
      "Режим обслуживания меняет доступность публичного сайта для посетителей. Проверьте состояние сайта перед переключением.",
  },
  {
    "section_help.open": "Section help",
    "section_help.short": "Help",
    "section_help.related": "Related sections",
    "section_help.overview":
      "See what needs attention. Open Entries to continue editing or Publication to check the queue.",
    "section_help.content":
      "Choose an entry in the tree or create a draft. Edit fields and blocks in Content and the page path in Address. Visitors see changes after publication.",
    "section_help.media":
      "Upload images and files, update their captions, and check where they are used. To insert a file, select it from the library in the entry editor.",
    "section_help.navigation":
      "Edit the site menu here. Check the order and links, record the version, then use publication to update the live menu.",
    "section_help.publication":
      "Choose drafts under Ready to publish. Calendar shows scheduled releases and History shows what is already live. A changeset groups related changes.",
    "section_help.search":
      "Enter a query to find entries in the site index. Open a result to view the entry. System shows index status.",
    "section_help.integrations":
      "Connect a channel first, then select the event in Bindings. Deliveries shows the result and the history of attempts.",
    "section_help.payments":
      "Use Providers to set up a payment connection. Payments lists operations and Events shows how they were processed.",
    "section_help.privacy":
      "Open a form response, quiz run, or lead from its list, or enter its record ID. Choose an action and review which copies it affects.",
    "section_help.forms":
      "Create a form and its fields, then select it in an entry block. Visitor responses appear in Form responses.",
    "section_help.quizzes":
      "Create a quiz with questions and outcomes, then select it in an entry block. Results appear in Quiz runs.",
    "section_help.submissions":
      "Filter responses by form and open a submission. When a lead was created from a submission, handle it in Leads.",
    "section_help.quiz_runs": "Select a quiz and check the status, answers, and outcome of a run.",
    "section_help.leads":
      "Check where a lead came from and its status. For delivery to an external system, open Deliveries under Integrations.",
    "section_help.theme":
      "The theme controls site appearance. Shared settings can affect multiple pages. Edit individual page content in Entries.",
    "section_help.users":
      "Staff sign into Admin and roles determine available actions. Service accounts are for agents and integrations. Check the role and scope before granting access.",
    "section_help.analytics":
      "Connect a counter or tag manager and then check its status. These settings apply to the whole site.",
    "section_help.notifications":
      "Configure system notifications here. Personal notification preferences are in the account menu.",
    "section_help.settings":
      "Site identity supplies shared details to the theme and search engines. Verification is for external services. Routing affects site addresses.",
    "section_help.skills":
      "Browse add-ons and package updates for the CMS. Configure installed extensions in Extensions.",
    "section_help.audit":
      "See who changed content or settings and when. Use filters to find an operation and check its result.",
    "section_help.system":
      "See the health of the Core, database, jobs, and indexes. Start with the affected service when diagnosing an error.",
    "section_help.extensions":
      "Choose an installed extension to check its status or open its settings. Compatibility shows whether it can run with the current Core.",
    "section_help.maintenance":
      "Maintenance mode affects whether visitors can reach the public site. Check the site status before switching it.",
  },
);
