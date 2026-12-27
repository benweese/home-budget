# Changelog

This file is history and no longer grows. Newer releases and their notes are on the
[Releases page](https://github.com/benweese/home-budget/releases).

## [1.10.0](https://github.com/benweese/home-budget/compare/v1.9.0...v1.10.0) (2026-12-27)


### Features

* **demo:** one household behind every page, and no empty pages in the public demo ([#398](https://github.com/benweese/home-budget/issues/398)) ([58d032c](https://github.com/benweese/home-budget/commit/58d032cd1838c6bb0e795bd58ae5238513b0788f))
* **landing:** show what 1.9.0 does, and say what goes to an AI ([#402](https://github.com/benweese/home-budget/issues/402)) ([3f7bd18](https://github.com/benweese/home-budget/commit/3f7bd1879a6cf48e48c2c559303eaca6dda930e1))


### Performance

* **web:** open faster by loading the other pages after the first ([#399](https://github.com/benweese/home-budget/issues/399)) ([bd4f274](https://github.com/benweese/home-budget/commit/bd4f2742c28439fac327cea175f4635c2a55457c))


### Documentation

* add JSDoc to the last undocumented web and worker exports ([#411](https://github.com/benweese/home-budget/issues/411)) ([c031a40](https://github.com/benweese/home-budget/commit/c031a40c81ab01921621be353133a193fd97d4c9))
* bring the developer and operator docs up to date with the code ([#404](https://github.com/benweese/home-budget/issues/404)) ([41f1e91](https://github.com/benweese/home-budget/commit/41f1e91406bf1308b13364238212d372e4ad82f0))
* bring the feature pages up to date with 1.9.0 ([#401](https://github.com/benweese/home-budget/issues/401)) ([41ed987](https://github.com/benweese/home-budget/commit/41ed98750d5fd43815a82d9e7e821da64f77e2f1))
* **core:** add JSDoc to the last third of the exports ([#408](https://github.com/benweese/home-budget/issues/408)) ([dac7337](https://github.com/benweese/home-budget/commit/dac73371d343ef035d415ffd50d01014e3a5491d))
* **web:** add JSDoc to the web app exports ([#409](https://github.com/benweese/home-budget/issues/409)) ([3e13925](https://github.com/benweese/home-budget/commit/3e1392538fd22a3b7f5e544bbdf3cf143a774d40))
* **worker:** add JSDoc to the exported declarations ([#405](https://github.com/benweese/home-budget/issues/405)) ([b6890cf](https://github.com/benweese/home-budget/commit/b6890cf08b74adaf5e95a2f11bd4d4fdab17a6ae))

## [1.9.0](https://github.com/benweese/home-budget/compare/v1.8.0...v1.9.0) (2026-12-24)


### Features

* a shorter menu with Bills and dates, Goals and Reports hubs ([#396](https://github.com/benweese/home-budget/issues/396)) ([5bc484f](https://github.com/benweese/home-budget/commit/5bc484fd287f6764cb1a7016fbd76975a02d01d8))
* add a Christmas card list and December plans ([#381](https://github.com/benweese/home-budget/issues/381)) ([6c3f284](https://github.com/benweese/home-budget/commit/6c3f284e45105a28b662893e0bbed625ff86bf1d))
* add a College page for 529 savings and school-year costs ([#395](https://github.com/benweese/home-budget/issues/395)) ([05ff03d](https://github.com/benweese/home-budget/commit/05ff03d6e2fb3ff1625a6a3713f219cd5ea4db56))
* add a Retirement page with savings and Social Security ranges ([#394](https://github.com/benweese/home-budget/issues/394)) ([3a97ac5](https://github.com/benweese/home-budget/commit/3a97ac5a7479c2d2f71e0b721a1364b4cc346741))
* let the admin add and remove Christmas buyers ([#397](https://github.com/benweese/home-budget/issues/397)) ([4211c03](https://github.com/benweese/home-budget/commit/4211c0385c3530c92c41ed4f8b31c7623737e94d))
* mark Christmas gifts bought from a saved receipt ([#389](https://github.com/benweese/home-budget/issues/389)) ([9ded810](https://github.com/benweese/home-budget/commit/9ded8101e10277b2c88b0100c8c477062682937b))


### Bug fixes

* stop a deploy from breaking login ([#392](https://github.com/benweese/home-budget/issues/392)) ([3c50277](https://github.com/benweese/home-budget/commit/3c50277d6472d4a0febe7d69fe409140e12cd075))

## [1.8.0](https://github.com/benweese/home-budget/compare/v1.7.0...v1.8.0) (2026-12-24)


### Features

* add receipts that Bob reads and you check ([#380](https://github.com/benweese/home-budget/issues/380)) ([92c0158](https://github.com/benweese/home-budget/commit/92c0158cfcd6be04a5b4b53be5b5a3337524174f))
* attach receipts to the breakdown PDF ([#382](https://github.com/benweese/home-budget/issues/382)) ([94ce269](https://github.com/benweese/home-budget/commit/94ce269ada7eae60ab88aec0efe5bf5af1231c6f))
* Christmas gift lists, budgets per buyer and closing a year (core, API) ([#365](https://github.com/benweese/home-budget/issues/365)) ([0fbc0d1](https://github.com/benweese/home-budget/commit/0fbc0d13cfe755e1224ca3870f0fa122a0bbd27e))
* let Bob answer questions about your tax records ([#368](https://github.com/benweese/home-budget/issues/368)) ([ecf47fa](https://github.com/benweese/home-budget/commit/ecf47fae045b3e9c0f7f95f89701fd967ff2d616))
* let pending Ledger charges be changed and removed until they post ([#377](https://github.com/benweese/home-budget/issues/377)) ([8711970](https://github.com/benweese/home-budget/commit/8711970ea361086310d6ce9d00781625c761c3d6))
* let the debt management plan payoff order be picked ([#366](https://github.com/benweese/home-budget/issues/366)) ([2e3932a](https://github.com/benweese/home-budget/commit/2e3932a3b462e6a23f7fc532b78f36ee17e8671f))
* let the family loan have a Ledger tag like other debts ([#386](https://github.com/benweese/home-budget/issues/386)) ([62a5b22](https://github.com/benweese/home-budget/commit/62a5b2294cc179ec1511abf4bebe70d7ca74c4d7))
* make a PDF breakdown of a fund or tag to send ([#379](https://github.com/benweese/home-budget/issues/379)) ([cac07ab](https://github.com/benweese/home-budget/commit/cac07ab2fb52ca2d77744577f89185dcaf946621))
* show why money came out of savings in Year in review ([#364](https://github.com/benweese/home-budget/issues/364)) ([e931e02](https://github.com/benweese/home-budget/commit/e931e0231fc6acbc3861a9c4158cc9154e7f6001))
* suggest a tax form amount from spending with Bob ([#367](https://github.com/benweese/home-budget/issues/367)) ([9b33016](https://github.com/benweese/home-budget/commit/9b330163e71854a4c8d261f5b478de01812283bd))
* **web:** add a This week card to the dashboard ([#369](https://github.com/benweese/home-budget/issues/369)) ([7c09bd8](https://github.com/benweese/home-budget/commit/7c09bd8f7ebc1dec3ef82359c0cf2e75c2979017))
* **web:** add the Christmas page ([#370](https://github.com/benweese/home-budget/issues/370)) ([1e6d93a](https://github.com/benweese/home-budget/commit/1e6d93ad21376abf746a603de38e924cd2cc4af6))


### Bug fixes

* **web:** stop field mistakes and the file button pushing pages sideways at large text ([#385](https://github.com/benweese/home-budget/issues/385)) ([f1531d3](https://github.com/benweese/home-budget/commit/f1531d33896030197344330e72f4d425f58ec883))

## [1.7.0](https://github.com/benweese/home-budget/compare/v1.6.0...v1.7.0) (2026-12-21)


### Features

* add free-form reminders ([#355](https://github.com/benweese/home-budget/issues/355)) ([a17872e](https://github.com/benweese/home-budget/commit/a17872e9894a4ddfe4355dbb58e0c05d369b9f01))
* **core:** tax forms, yearly checklist and the H&R Block worksheet ([#354](https://github.com/benweese/home-budget/issues/354)) ([9389ff2](https://github.com/benweese/home-budget/commit/9389ff2aeb21f26dd785f20199df4b966f490b32))
* move the family loan into Debts ([#352](https://github.com/benweese/home-budget/issues/352)) ([d90aaef](https://github.com/benweese/home-budget/commit/d90aaef54ec65910b96e4879a32dc0cd188436b1))
* track a debt management plan and debt tags in Debts ([#363](https://github.com/benweese/home-budget/issues/363)) ([eed8469](https://github.com/benweese/home-budget/commit/eed84696a2ed7c57d3d29e676fa19f8937f7158b))
* **web:** Taxes page with form entry, checklist and worksheet ([#357](https://github.com/benweese/home-budget/issues/357)) ([6b9d901](https://github.com/benweese/home-budget/commit/6b9d9019abd0430584e24ca59b5d83978a005658))
* **worker:** set one month's amount from a forwarded bill ([#362](https://github.com/benweese/home-budget/issues/362)) ([0901cc4](https://github.com/benweese/home-budget/commit/0901cc46b5008b0a42d33d76be266c52927bcb9f))
* **worker:** taxes API, tables and demo data ([#356](https://github.com/benweese/home-budget/issues/356)) ([8b31c74](https://github.com/benweese/home-budget/commit/8b31c7491153b597220b2ff1a9333219dc1ec9ef))


### Bug fixes

* **web:** stop setup asking for another envelope, make Not now stick ([#360](https://github.com/benweese/home-budget/issues/360)) ([cb99d44](https://github.com/benweese/home-budget/commit/cb99d44ecf9191155167d3f069695a9a76c859a7))
* **worker:** read slash dates as US month/day and say why a Discord post failed ([#361](https://github.com/benweese/home-budget/issues/361)) ([9da2985](https://github.com/benweese/home-budget/commit/9da29851522750ac0a87dfb1905bb1bcc77a8d02))

## [1.6.0](https://github.com/benweese/home-budget/compare/v1.5.0...v1.6.0) (2026-12-19)


### Features

* only the bank posts a line; a person cannot set Posted ([#349](https://github.com/benweese/home-budget/issues/349)) ([3f5e33d](https://github.com/benweese/home-budget/commit/3f5e33d4f7537e05c039159502c5eb0a4ef15117))
* show what the envelopes hold on each Ledger day ([#347](https://github.com/benweese/home-budget/issues/347)) ([60a6d0f](https://github.com/benweese/home-budget/commit/60a6d0fc3fcab1124705288ff39b403a17b96c23))
* **web:** Debts page and payoff planner ([#343](https://github.com/benweese/home-budget/issues/343)) ([0143767](https://github.com/benweese/home-budget/commit/014376713ce51d3c5d5e3abe17e662be444c3777))
* **web:** show the day each debt balance was last typed in ([#351](https://github.com/benweese/home-budget/issues/351)) ([9ae7d16](https://github.com/benweese/home-budget/commit/9ae7d16d6ae91c8d689c0d7de606709c73f784e1))
* **worker:** debts API, table and demo data ([#340](https://github.com/benweese/home-budget/issues/340)) ([6da52e4](https://github.com/benweese/home-budget/commit/6da52e4623739230ce341bf5111360146f4763b0))


### Bug fixes

* year in review layout, cards in step and a calmer sentence size ([#346](https://github.com/benweese/home-budget/issues/346)) ([dab8c29](https://github.com/benweese/home-budget/commit/dab8c298a393da7b7cc33f9a4b6d4c361120c0ef))

## [1.5.0](https://github.com/benweese/home-budget/compare/v1.4.1...v1.5.0) (2026-12-18)


### Features

* backup fund target and progress, large deposit suggestion, reason on savings pulls ([#338](https://github.com/benweese/home-budget/issues/338)) ([14d174a](https://github.com/benweese/home-budget/commit/14d174a96c0ed1c164e9eb9687f2cde63d16f6c8))
* **core:** debts, the payoff plan and promo reminders ([#335](https://github.com/benweese/home-budget/issues/335)) ([baae954](https://github.com/benweese/home-budget/commit/baae954f4cda7337d1194180d1060d56c30c8ff3))
* **core:** warn about big yearly bills 90 and 30 days ahead ([#334](https://github.com/benweese/home-budget/issues/334)) ([9eb4ebd](https://github.com/benweese/home-budget/commit/9eb4ebd1c217f812e813f39d22d29d2986db8b06))
* **flags:** flag a recurring bill that has gone unpaid three times as probably ended ([#337](https://github.com/benweese/home-budget/issues/337)) ([eb9cabb](https://github.com/benweese/home-budget/commit/eb9cabb2aadc58015fa5d031378ef2d74dfeec6f))
* planned costs, needs in the forecast and a "can we afford it?" answer for wants ([#342](https://github.com/benweese/home-budget/issues/342)) ([382381f](https://github.com/benweese/home-budget/commit/382381fed1b877ae1b99c2011d9d159cdaa41055))
* **recap:** monthly recap and who spent it ([#336](https://github.com/benweese/home-budget/issues/336)) ([892b025](https://github.com/benweese/home-budget/commit/892b0255364cee0151d479fb4f41c32c0d5c2b1e))
* sale events on the Envelopes page ([#339](https://github.com/benweese/home-budget/issues/339)) ([2bc2621](https://github.com/benweese/home-budget/commit/2bc2621193fc42bcb9798313f728e45ba8068507))


### Bug fixes

* year in review counts every paycheck and leaves fund spending out ([#345](https://github.com/benweese/home-budget/issues/345)) ([8cd6846](https://github.com/benweese/home-budget/commit/8cd68465814dfd4f69dbfdb58f75f224c4781f90))

## [1.4.1](https://github.com/benweese/home-budget/compare/v1.4.0...v1.4.1) (2026-12-17)


### Bug fixes

* **flags:** a plain store name no longer matches a longer recurring item ([#332](https://github.com/benweese/home-budget/issues/332)) ([79d7430](https://github.com/benweese/home-budget/commit/79d74304d7b0a624c3473c9e68c57b35dde75a17))

## [1.4.0](https://github.com/benweese/home-budget/compare/v1.3.0...v1.4.0) (2026-12-17)


### Features

* bill calendar page ([#307](https://github.com/benweese/home-budget/issues/307)) ([3d513ff](https://github.com/benweese/home-budget/commit/3d513ff21e46cf125eccffdf6bf7db6e72b4e04f))
* **bob:** read Insights and flags, and explain why a flag was raised ([#285](https://github.com/benweese/home-budget/issues/285)) ([0a7961c](https://github.com/benweese/home-budget/commit/0a7961c421dfe1e5f1bd2a171cf3137c3fe104fc))
* **envelopes:** goals with dates on funds ([#309](https://github.com/benweese/home-budget/issues/309)) ([b649026](https://github.com/benweese/home-budget/commit/b6490267b7f22c1e2f3976b2ffae304c85710529))
* low-balance alert in Discord when the forecast dips under a floor ([#312](https://github.com/benweese/home-budget/issues/312)) ([85e2de0](https://github.com/benweese/home-budget/commit/85e2de0f5015a328d37bfbed4aa73af8c2f5a0c0))
* merchant cleanup wizard for the admin ([#271](https://github.com/benweese/home-budget/issues/271)) ([e2932d4](https://github.com/benweese/home-budget/commit/e2932d4ab78fb581f8a695a471a36bb8eda717e6))
* offer to make a rule when a charge is moved to another envelope ([#310](https://github.com/benweese/home-budget/issues/310)) ([035e88d](https://github.com/benweese/home-budget/commit/035e88dacb2a62654776fe06aee0c33bb33757a4))
* **reconcile:** undo the last reconcile and an admin change history ([#280](https://github.com/benweese/home-budget/issues/280)) ([8781d50](https://github.com/benweese/home-budget/commit/8781d50a08e83ec82c46e081d52b987354d74adc))
* subscription audit in Ask Bob and on the Recurring page ([#306](https://github.com/benweese/home-budget/issues/306)) ([4a58837](https://github.com/benweese/home-budget/commit/4a58837bc1eb122d4320b4612b6927fe9ca72b7a))
* **web:** a Household setup wizard for the admin ([#286](https://github.com/benweese/home-budget/issues/286)) ([581911e](https://github.com/benweese/home-budget/commit/581911e651df35bb99b9a54a4e86e7d1d566acd5))
* **web:** drag a Ledger line to a day and a place, with a Move to a day form ([#288](https://github.com/benweese/home-budget/issues/288)) ([2203ffb](https://github.com/benweese/home-budget/commit/2203ffb2163b411688ad9d5ce23a1dce821466b2))
* **web:** five dashboard columns on a wide desktop, Hide on every card, months setting for Last few months ([#287](https://github.com/benweese/home-budget/issues/287)) ([0e9294b](https://github.com/benweese/home-budget/commit/0e9294bf7f6331f389d665f6b380c202a764042d))
* **web:** pick an avatar colour and icon, or upload a picture ([#291](https://github.com/benweese/home-budget/issues/291)) ([b98abcc](https://github.com/benweese/home-budget/commit/b98abcc20a8d98cf0a7a44434ee0853704e95e02))


### Bug fixes

* **discord:** the low-balance alert uses the cushion when no floor is set ([#325](https://github.com/benweese/home-budget/issues/325)) ([e43408b](https://github.com/benweese/home-budget/commit/e43408bae5c26ca026a88c400c7313642c41f321))
* **flags:** the most specific recurring item wins a charge ([#329](https://github.com/benweese/home-budget/issues/329)) ([17875a9](https://github.com/benweese/home-budget/commit/17875a9057493a1640f6863ff3ab03046ea64c55))
* say how far under the cushion a day is, and drop the unused low-balance floor ([#331](https://github.com/benweese/home-budget/issues/331)) ([570c320](https://github.com/benweese/home-budget/commit/570c320cd2aec4c4a44360525aaae17bd2e043ca))
* say why a forwarded bill didn't post or match ([#324](https://github.com/benweese/home-budget/issues/324)) ([d8ff9e7](https://github.com/benweese/home-budget/commit/d8ff9e701ebcdbf0816de637634bcce76f99c07c))
* **web:** the Lynx Ledger never scrolls sideways at the largest text on a 320px phone ([#290](https://github.com/benweese/home-budget/issues/290)) ([76e55e2](https://github.com/benweese/home-budget/commit/76e55e206d199905f83cce151e5d384620253e64))

## [1.3.0](https://github.com/benweese/home-budget/compare/v1.2.0...v1.3.0) (2026-12-15)


### Features

* a flag when a Recurring subscription or bill's price goes up ([#301](https://github.com/benweese/home-budget/issues/301)) ([06634a1](https://github.com/benweese/home-budget/commit/06634a1015d36686ca54112b4c5608f922d0a252))
* a person's own note on any Ledger line ([#294](https://github.com/benweese/home-budget/issues/294)) ([aa3fe11](https://github.com/benweese/home-budget/commit/aa3fe1110884c9f114b9b3149463026061cfa80e))
* a person's own note on any Ledger line ([#294](https://github.com/benweese/home-budget/issues/294)) ([3334746](https://github.com/benweese/home-budget/commit/33347467bd8a7b180af09bf0b59a78abaf25ce53))
* ask whether a changed bill amount should stay, and set bills from Discord ([#295](https://github.com/benweese/home-budget/issues/295)) ([5e98bff](https://github.com/benweese/home-budget/commit/5e98bff84214dd12af7aaf79a465e22be4098366))
* **bob:** answer year in review questions and add a dashboard card ([#305](https://github.com/benweese/home-budget/issues/305)) ([69a2262](https://github.com/benweese/home-budget/commit/69a22629c43395e5db977e65b0a259886c20f22b))
* change or skip one planned date of a recurring item ([#293](https://github.com/benweese/home-budget/issues/293)) ([19b1dc4](https://github.com/benweese/home-budget/commit/19b1dc461e01e9e691c5ff7532476ce37b21e970))
* **core:** year in review view model ([#299](https://github.com/benweese/home-budget/issues/299)) ([e4102a3](https://github.com/benweese/home-budget/commit/e4102a3aa7e441694c695b63af249b596b67b54c))
* **mortgage:** plan a borrow before saving it ([#302](https://github.com/benweese/home-budget/issues/302)) ([75cf586](https://github.com/benweese/home-budget/commit/75cf586d224e568aa3ae1f161c88a29168887edc))
* read a forwarded bill email and set that month's amount, or ask for a check ([#313](https://github.com/benweese/home-budget/issues/313)) ([432869e](https://github.com/benweese/home-budget/commit/432869e26785a097493f5cc3db34d7d62e0aa106))
* tag chips on Ledger lines and a Tag totals dashboard card ([#297](https://github.com/benweese/home-budget/issues/297)) ([3a13107](https://github.com/benweese/home-budget/commit/3a13107ff05cd05bf3b2ea5dafc74868bf4df487))
* **web:** year in review page and hours-a-week setting ([#303](https://github.com/benweese/home-budget/issues/303)) ([93431af](https://github.com/benweese/home-budget/commit/93431afbaca59a05fd540ecb810a302220b6668f))
* week ahead for Ask Bob and the morning brief ([#296](https://github.com/benweese/home-budget/issues/296)) ([cff5dbe](https://github.com/benweese/home-budget/commit/cff5dbe457a293aeefcf13c608098e7aa1237b59))
* what-if mode with a runway ([#304](https://github.com/benweese/home-budget/issues/304)) ([406de54](https://github.com/benweese/home-budget/commit/406de54e757af2b0ffd8154ff667fc7062a3b028))


### Bug fixes

* **mocks:** show Recently added rows in the demo ([#308](https://github.com/benweese/home-budget/issues/308)) ([4aaeee1](https://github.com/benweese/home-budget/commit/4aaeee1a85b67746d45a7a82d4e4f0f7504ba7fb))
* **worker:** stop counting posted lines twice when the bank balance-date lags ([#321](https://github.com/benweese/home-budget/issues/321)) ([97cb30f](https://github.com/benweese/home-budget/commit/97cb30fd6cb2e45289176cd5337135e109c8fb0a))

## [1.2.0](https://github.com/benweese/home-budget/compare/v1.1.0...v1.2.0) (2026-12-13)


### Features

* a bottom tab bar with icons on phones ([#282](https://github.com/benweese/home-budget/issues/282)) ([3cd2ce4](https://github.com/benweese/home-budget/commit/3cd2ce434693b0c32c2581182b4917e7e8d7576b))
* a flat sidebar and an Account page that holds Manage, Settings, Help and Log out ([#278](https://github.com/benweese/home-budget/issues/278)) ([4c811d8](https://github.com/benweese/home-budget/commit/4c811d8e77a2916a06877f08b3ec63ad26b27dd0))
* answer a flag with It's fine or Remind me in a week, and show the open flag count ([#279](https://github.com/benweese/home-budget/issues/279)) ([621cde4](https://github.com/benweese/home-budget/commit/621cde4343d39497dca99e58ed7ddace21177dfc))
* **bob:** savings chip and everyday wordings for Ask Bob ([#269](https://github.com/benweese/home-budget/issues/269)) ([5ad8fe8](https://github.com/benweese/home-budget/commit/5ad8fe816cbeb478d674b67c3394e7f7ce2f1e3a))
* mark a Ledger line to look at later ([#281](https://github.com/benweese/home-budget/issues/281)) ([0f0caea](https://github.com/benweese/home-budget/commit/0f0caea3802d08f7a7a41149869ad5fe44f54f9b))
* report a problem from the app and Discord ([#275](https://github.com/benweese/home-budget/issues/275)) ([c7add4a](https://github.com/benweese/home-budget/commit/c7add4a893cec588221750fb4fd990e6c98199c6))
* **web:** Can I spend this? loads with the envelopes folded on a phone ([#284](https://github.com/benweese/home-budget/issues/284)) ([4385c10](https://github.com/benweese/home-budget/commit/4385c103a9490d14bc77b769d4faf31baee7185e))
* **worker:** rate-limit writes and Bob questions, refuse cross-site writes, document hardening ([#277](https://github.com/benweese/home-budget/issues/277)) ([1e2a095](https://github.com/benweese/home-budget/commit/1e2a0958b780439744ec556bda28c133bc022dfb))


### Bug fixes

* remove the committed node_modules symlink and ignore it ([#270](https://github.com/benweese/home-budget/issues/270)) ([2f13358](https://github.com/benweese/home-budget/commit/2f133584287ddfaa720b36c3bf5ca9a18beff286))


### Documentation

* add a PR body template that leads with intent, zone, invariants and rollback ([#273](https://github.com/benweese/home-budget/issues/273)) ([236fbec](https://github.com/benweese/home-budget/commit/236fbec84a0828c476dfae1b09c77ca5563e1cfc))
* add the zone map and label each PR with its highest zone ([#274](https://github.com/benweese/home-budget/issues/274)) ([0a95bb4](https://github.com/benweese/home-budget/commit/0a95bb446fc1bb876606a92254fd975f48b3d583))

## [1.1.0](https://github.com/benweese/home-budget/compare/v1.0.0...v1.1.0) (2026-12-12)


### Features

* **bob:** stop model calls that hold a canary token and raise a high flag ([#263](https://github.com/benweese/home-budget/issues/263)) ([a77a029](https://github.com/benweese/home-budget/commit/a77a02924ce0066dca0b6fb9912f41ffa40efa9e))


### Documentation

* add the rule-table rule and branch naming to CLAUDE.md ([#268](https://github.com/benweese/home-budget/issues/268)) ([83c4eb3](https://github.com/benweese/home-budget/commit/83c4eb3641f529e4e1aaf6ad93caa7f7f2a24e4a))
* slim package CLAUDE.md files ([#261](https://github.com/benweese/home-budget/issues/261)) ([55b46ca](https://github.com/benweese/home-budget/commit/55b46ca40ccae9c894304b10c8bd68abf8d2cdb4))
* track how often features get reverted or fixed, and log tasks agents couldn't land ([#265](https://github.com/benweese/home-budget/issues/265)) ([dd0094f](https://github.com/benweese/home-budget/commit/dd0094fd4041fa1bbc6cd1f8a9484f745e9c2231))

## [1.0.0](https://github.com/benweese/home-budget/compare/v0.7.0...v1.0.0) (2026-12-12)


### Features

* **bob:** Bob suggests savings plans and charges, and you confirm them, in the app and in Discord ([#252](https://github.com/benweese/home-budget/issues/252)) ([5eab738](https://github.com/benweese/home-budget/commit/5eab7387161305ea67c585b02961e689a52c68e5))
* **core:** close an envelope for this week only ([#238](https://github.com/benweese/home-budget/issues/238)) ([0c89be4](https://github.com/benweese/home-budget/commit/0c89be4d8f0348ec54686da3d2f5ff22a9b8e0f8))
* **core:** drop the mortgage set-aside setting, the Escrow is the mortgage ([#231](https://github.com/benweese/home-budget/issues/231)) ([3b432a0](https://github.com/benweese/home-budget/commit/3b432a004cd983d5677a43c717d987428dd91b15))
* **core:** let the admin correct what a fund has left ([#232](https://github.com/benweese/home-budget/issues/232)) ([baf598c](https://github.com/benweese/home-budget/commit/baf598c3085f77e672e3cf297860736a83c5d8eb))
* **core:** let the admin edit the built-in Groceries, Shopping and Eating out envelopes ([#234](https://github.com/benweese/home-budget/issues/234)) ([8feab1e](https://github.com/benweese/home-budget/commit/8feab1ea0e6230fc8b7af2cf56f78292a3bd7fa6))
* **core:** one alias per place, with type-ahead ([#244](https://github.com/benweese/home-budget/issues/244)) ([912f793](https://github.com/benweese/home-budget/commit/912f793c0bc40ce82d7b816deedbcf592a2cf4ba))
* **core:** search the Ledger with filters ([#242](https://github.com/benweese/home-budget/issues/242)) ([744ca3c](https://github.com/benweese/home-budget/commit/744ca3c609bb9230c48b59cc7529df05ca055c70))
* **core:** split one charge across envelopes by the tags in its note ([#225](https://github.com/benweese/home-budget/issues/225)) ([b4a10ac](https://github.com/benweese/home-budget/commit/b4a10ac2371ff33dee2afa85e9300d345744871a))
* **core:** split the Escrow across paychecks and end the old set-aside items ([#226](https://github.com/benweese/home-budget/issues/226)) ([3c510ec](https://github.com/benweese/home-budget/commit/3c510ecee52236ec898fa0dee5a49188237debc7))
* **envelopes:** let the member make, change, close and reopen custom and fund envelopes ([#233](https://github.com/benweese/home-budget/issues/233)) ([5499d9b](https://github.com/benweese/home-budget/commit/5499d9b784e611a15b16da90510488383930d856))
* **flags:** warning flags on the dashboard and the Lynx Ledger ([#255](https://github.com/benweese/home-budget/issues/255)) ([11edc47](https://github.com/benweese/home-budget/commit/11edc4717d11b0346a8ddddde7649ee56c6a624a))
* give both people every Bob tool and add an Ask Bob box under four pages ([#248](https://github.com/benweese/home-budget/issues/248)) ([bc2fc27](https://github.com/benweese/home-budget/commit/bc2fc27af982814c165c19f0bda33cd659cb69ff))
* Insights as five dashboard widgets (highlights, this month vs last, envelopes, top stores, trend) ([#251](https://github.com/benweese/home-budget/issues/251)) ([ed3bb12](https://github.com/benweese/home-budget/commit/ed3bb125d09fac38422e8d0f60b4b0fa0a3031cf))
* **ledger:** pick tags from the list and show each line's kind ([#240](https://github.com/benweese/home-budget/issues/240)) ([8de1732](https://github.com/benweese/home-budget/commit/8de173225081e3ca248a599651c635ff0ca8ad28))
* **plans:** plan savings for something you want to buy, shared or private ([#245](https://github.com/benweese/home-budget/issues/245)) ([816631a](https://github.com/benweese/home-budget/commit/816631a65a30e369fbf2767043d565d8884891b7))
* **spend:** add sales tax by place to Can I spend, and let Bob answer plain spend questions with no model ([#239](https://github.com/benweese/home-budget/issues/239)) ([420d150](https://github.com/benweese/home-budget/commit/420d1505277d428677f38397b7cc73f3eeb6efa2))
* **tags:** a defined tag list and an admin Tags page ([#237](https://github.com/benweese/home-budget/issues/237)) ([262b49f](https://github.com/benweese/home-budget/commit/262b49f11d4f0273b9aed97b5b44b918a1195189))
* track what each store's amounts do (history on Aliases, for later Insights) ([#243](https://github.com/benweese/home-budget/issues/243)) ([9812011](https://github.com/benweese/home-budget/commit/981201176acbd3699e20a7da78c057c75da1fd47))
* **web:** a grouped, collapsible sidebar replaces the top menu ([#256](https://github.com/benweese/home-budget/issues/256)) ([0f50352](https://github.com/benweese/home-budget/commit/0f503523d7e095cb7b82942733962271bf13ea55))
* **web:** edit the dashboard on a drag grid, with buttons beside every drag ([#241](https://github.com/benweese/home-budget/issues/241)) ([cccc87f](https://github.com/benweese/home-budget/commit/cccc87f349291225c43043270686b20970d83b47))
* **web:** open Reconcile on a phone, with Pull now and its answer up top ([#249](https://github.com/benweese/home-budget/issues/249)) ([8da449e](https://github.com/benweese/home-budget/commit/8da449e327f8c94814b1168f25b5cd70493086b5))
* **web:** show today's balance in Can I spend's Next payday block ([#253](https://github.com/benweese/home-budget/issues/253)) ([283fe70](https://github.com/benweese/home-budget/commit/283fe70bf10340705fb7b5bfb74e73f30fa0615f))
* **worker:** book the real neuron count Bob's model reports ([#222](https://github.com/benweese/home-budget/issues/222)) ([2df25fe](https://github.com/benweese/home-budget/commit/2df25fea0eebb14643852f2f03f3984cae497fa7))
* **worker:** let Bob's model propose one alias per place; the admin confirms ([#246](https://github.com/benweese/home-budget/issues/246)) ([79672e8](https://github.com/benweese/home-budget/commit/79672e89c5c5d9aa5d18a35dbd2d6dc8b337409f))


### Bug fixes

* **a11y:** wait for the sidebar to remember a closed group before reloading ([#262](https://github.com/benweese/home-budget/issues/262)) ([972d367](https://github.com/benweese/home-budget/commit/972d36774f1285c53fabc8b8e3742ad71e9d85e2))
* **core:** give entries the owner their card or alias says, and show a recurring item's owner ([#230](https://github.com/benweese/home-budget/issues/230)) ([6a64d81](https://github.com/benweese/home-budget/commit/6a64d815ef469dbcff0a0b7f34bed892634b732f))
* **core:** instantInZone is no longer an hour early where the clocks skip midnight ([#235](https://github.com/benweese/home-budget/issues/235)) ([751d969](https://github.com/benweese/home-budget/commit/751d969021f3dc7d6a40d24fab31f1c82edf78a4))
* stop the double health alert for one missed pull, and show why a pull failed on Reconcile ([#247](https://github.com/benweese/home-budget/issues/247)) ([03bc525](https://github.com/benweese/home-budget/commit/03bc52560b7d52ca117b61e81bff530afeee2c97))
* **web:** keep one status region in the Ledger edit form ([#254](https://github.com/benweese/home-budget/issues/254)) ([b9b0c08](https://github.com/benweese/home-budget/commit/b9b0c0885e990a69d61bed3a21be971de99ad2e6))
* **web:** make the Ledger edit-transaction form a clean aligned grid ([#229](https://github.com/benweese/home-budget/issues/229)) ([4a7d4f8](https://github.com/benweese/home-budget/commit/4a7d4f8199c13bfaa02775d9bc63fa0bfc745532))
* **web:** stop Find and fix pushing the Ledger sideways at 300% text on a 320px phone ([#227](https://github.com/benweese/home-budget/issues/227)) ([96807d0](https://github.com/benweese/home-budget/commit/96807d0cf8dfe06b45539eb5f35d9f11309d88a4))
* **worker:** say that Bob's neuron counts are rounded up once, on the sum ([#224](https://github.com/benweese/home-budget/issues/224)) ([7106b6b](https://github.com/benweese/home-budget/commit/7106b6b990e07af2558addcd8ba705af38f0d28d))


### Documentation

* recommend the Workers and DevTools extensions and add a Debugging note ([#236](https://github.com/benweese/home-budget/issues/236)) ([94b74fc](https://github.com/benweese/home-budget/commit/94b74fcf7402fbbb1fd42b3957f634977bbcf8c1))

## [0.7.0](https://github.com/benweese/home-budget/compare/v0.6.1...v0.7.0) (2026-12-09)


### Features

* **core:** Bob's pure core: tools, chips, answer validator and the question flow ([#215](https://github.com/benweese/home-budget/issues/215)) ([5ce35a4](https://github.com/benweese/home-budget/commit/5ce35a466a3604525d4a8590c26a38333695d83e))
* **core:** split one monthly mortgage amount across paychecks ([#221](https://github.com/benweese/home-budget/issues/221)) ([1dde414](https://github.com/benweese/home-budget/commit/1dde4142b6e51cbaae14d9de87ecb2f14efe5ecc))
* **envelopes:** funds sit in savings, tagged spend builds what is owed to checking ([#208](https://github.com/benweese/home-budget/issues/208)) ([c2e7b18](https://github.com/benweese/home-budget/commit/c2e7b189fdcaaad178161de5bcbee953d73e8d22))
* **web:** add a "Jump to" list to the Help page ([#211](https://github.com/benweese/home-budget/issues/211)) ([5a230c6](https://github.com/benweese/home-budget/commit/5a230c6cb5c9aad47864c79da051e161e4e0cfc8))
* **web:** arrows under the Ledger's days to go earlier or later ([#209](https://github.com/benweese/home-budget/issues/209)) ([89ef4bd](https://github.com/benweese/home-budget/commit/89ef4bdba1a38a282abe836f0e05c8b399488bc1))
* **web:** compact rows for Cards, Money movements and Envelopes; only the admin changes envelopes ([#210](https://github.com/benweese/home-budget/issues/210)) ([ea370db](https://github.com/benweese/home-budget/commit/ea370db06ecbe98933786fab02b473bb36310beb))
* **web:** group Settings into sections that open ([#196](https://github.com/benweese/home-budget/issues/196)) ([39f8093](https://github.com/benweese/home-budget/commit/39f8093b6441a817c2a8a57df8abe4e3232bcbb8))
* **web:** show aliases as a compact list with an edit panel ([#206](https://github.com/benweese/home-budget/issues/206)) ([967fc8b](https://github.com/benweese/home-budget/commit/967fc8b3e1d15901a5f05b59819d101fce2ee414))
* **web:** show upcoming recurring items first and keep all items in a compact list ([#198](https://github.com/benweese/home-budget/issues/198)) ([6912cfc](https://github.com/benweese/home-budget/commit/6912cfc584582be22c2dec27bcacdd7e4bce3b96))
* **web:** the Ask Bob page ([#218](https://github.com/benweese/home-budget/issues/218)) ([2492716](https://github.com/benweese/home-budget/commit/2492716ad8b2e84676cbb11fc28a97fa00ba0250))
* **worker:** a daily brief posted to the Discord channel ([#219](https://github.com/benweese/home-budget/issues/219)) ([ffca722](https://github.com/benweese/home-budget/commit/ffca722c5ab9e4c8dbf085529e3000686ac9d485))
* **worker:** a Discord bot endpoint that answers /bob and /help ([#213](https://github.com/benweese/home-budget/issues/213)) ([9d3b2ff](https://github.com/benweese/home-budget/commit/9d3b2ff581f468997dd4eda88a73d197c0863dbc))
* **worker:** Bob's Worker side: askBob, POST /api/bob and the neuron cap ([#217](https://github.com/benweese/home-budget/issues/217)) ([25fdb25](https://github.com/benweese/home-budget/commit/25fdb2589ac763fd37570aa234fc8f5a656f0618))
* **worker:** Discord /balance, /spend, /envelopes and /funds ([#216](https://github.com/benweese/home-budget/issues/216)) ([da54bf7](https://github.com/benweese/home-budget/commit/da54bf799e716fe87891273c085cc58f21f6e119))


### Bug fixes

* **web:** let the Ledger lowest-day line wrap at 300% text on a small phone ([#212](https://github.com/benweese/home-budget/issues/212)) ([c4fced7](https://github.com/benweese/home-budget/commit/c4fced7327ba3bf86236ff8ede3b3165c2fcd814))
* **web:** stop the app name and the Ledger Checking today figure breaking mid-word at 300% text ([#214](https://github.com/benweese/home-budget/issues/214)) ([0282ced](https://github.com/benweese/home-budget/commit/0282ced947cd50324449aeb327a91498faa07797))
* **worker:** show private bills in the Discord brief with the amount and no name ([#220](https://github.com/benweese/home-budget/issues/220)) ([133a1c7](https://github.com/benweese/home-budget/commit/133a1c788b1b4298bc94658c71bee340e70836eb))

## [0.6.1](https://github.com/benweese/home-budget/compare/v0.6.0...v0.6.1) (2026-12-07)


### Bug fixes

* **web:** put Recently added last on Can I spend and keep the last five ([#199](https://github.com/benweese/home-budget/issues/199)) ([7ab5651](https://github.com/benweese/home-budget/commit/7ab5651f12e5b40d1552c50979cd35b26615d75e))

## [0.6.0](https://github.com/benweese/home-budget/compare/v0.5.0...v0.6.0) (2026-12-07)


### Features

* allow one recurring name on different days; add Subscription and Other kinds ([#172](https://github.com/benweese/home-budget/issues/172)) ([0feeec8](https://github.com/benweese/home-budget/commit/0feeec838359b305f46ad10aa73913fe851b9b12))
* **ci:** make the deploy run merge the release PR and release ([#185](https://github.com/benweese/home-budget/issues/185)) ([2bef69e](https://github.com/benweese/home-budget/commit/2bef69ee7fe6f592c43b70704bd141c640a55934))
* click into an envelope to see this week's charges ([#165](https://github.com/benweese/home-budget/issues/165)) ([92513d4](https://github.com/benweese/home-budget/commit/92513d4a16912adaa624e361aff18043ca0ef60c))
* dashboard widget grid with widths, hide and add, card settings, and separate phone and desktop layouts ([#173](https://github.com/benweese/home-budget/issues/173)) ([bf56e76](https://github.com/benweese/home-budget/commit/bf56e76debb6725787372b7d61a436421a3cae93))
* find lines by text or tag and fix their envelopes in one go ([#181](https://github.com/benweese/home-budget/issues/181)) ([6246c07](https://github.com/benweese/home-budget/commit/6246c07bc6c5211db248989876cff823451d8dd9))
* let each person edit their own name, picture, phone and cards on the Account page ([#161](https://github.com/benweese/home-budget/issues/161)) ([75494e3](https://github.com/benweese/home-budget/commit/75494e35749ca042c3a4309773ddd5f5777440ef))
* let the admin unlock a line and fix envelopes on locked lines ([#160](https://github.com/benweese/home-budget/issues/160)) ([58ce7f4](https://github.com/benweese/home-budget/commit/58ce7f40847b85643d9333877d1384b368874f60))
* merge several aliases into one ([#194](https://github.com/benweese/home-budget/issues/194)) ([b72091f](https://github.com/benweese/home-budget/commit/b72091f6a43ac5320d4c194e64503dbfe291d36d))
* owed to family starts from Settings and moves with tagged entries; funds cannot be private ([#170](https://github.com/benweese/home-budget/issues/170)) ([25ce5e0](https://github.com/benweese/home-budget/commit/25ce5e0c31937f5f942287341bc08a3b9fbcfe52))
* reorder the lines inside a Ledger day ([#174](https://github.com/benweese/home-budget/issues/174)) ([0e692f9](https://github.com/benweese/home-budget/commit/0e692f9f25f8acbe377a7187f82d5ef042075613))
* show money out in red with a minus and money in in green, everywhere ([#167](https://github.com/benweese/home-budget/issues/167)) ([1081e4e](https://github.com/benweese/home-budget/commit/1081e4e6a1dadeffe42cec6a074f99a7216145e6))
* **ui-tokens:** Increase Contrast palette reaches 7:1 for links, focus, red and green ([#192](https://github.com/benweese/home-budget/issues/192)) ([0029961](https://github.com/benweese/home-budget/commit/0029961c250296c23fbd28aab6715d4647c74bde))
* **web:** avatar menu for Account, Settings and Log out; menu bar with a Manage group on wide screens ([#163](https://github.com/benweese/home-budget/issues/163)) ([6da9e9c](https://github.com/benweese/home-budget/commit/6da9e9c806326d7249b00676c095c66b304b5caf))
* **web:** redesign the Money movements page with the list kit ([#176](https://github.com/benweese/home-budget/issues/176)) ([10367f7](https://github.com/benweese/home-budget/commit/10367f7d6937dc97b13ab6057d9ae4275d95f402))
* **web:** redesign the Recurring page with groups by type, monthly totals and the list kit ([#183](https://github.com/benweese/home-budget/issues/183)) ([8215f75](https://github.com/benweese/home-budget/commit/8215f7547e5bd68d60c3feafa2c30a0da46378c9))
* **web:** redesign the Settings page with sections, summary-list rows and a risky-changes section ([#177](https://github.com/benweese/home-budget/issues/177)) ([632f65e](https://github.com/benweese/home-budget/commit/632f65ed9141cabebbf15667c4f65de42ae07a84))
* **web:** shared list kit and a redesigned Aliases page ([#175](https://github.com/benweese/home-budget/issues/175)) ([d3f0181](https://github.com/benweese/home-budget/commit/d3f01815294c15e7d247d39883eaa5b91f40054c))
* **web:** show avatar and name in the header, drop Signed in as, share the Menu row on phones ([#189](https://github.com/benweese/home-budget/issues/189)) ([e4d1d7f](https://github.com/benweese/home-budget/commit/e4d1d7f625ba318555bdf5798a51d26483576b31))
* **web:** show the balance chart facts as a short list, not a paragraph ([#187](https://github.com/benweese/home-budget/issues/187)) ([b477446](https://github.com/benweese/home-budget/commit/b477446d0f9297d606c1490b97ae7b423988dab9))


### Bug fixes

* **ci:** make a deploy dry run make no Cloudflare calls ([#195](https://github.com/benweese/home-budget/issues/195)) ([a7c73aa](https://github.com/benweese/home-budget/commit/a7c73aaf317ab2ae42bed22e1bbb846c35f559c5))
* **ci:** match the release PR branch name in deploy ([#197](https://github.com/benweese/home-budget/issues/197)) ([7932380](https://github.com/benweese/home-budget/commit/793238034c01735c1a505ae04a6f864aa8d640e9))
* close the gaps a fresh review found in the editor pages ([#166](https://github.com/benweese/home-budget/issues/166)) ([4b7594f](https://github.com/benweese/home-budget/commit/4b7594f50dcdf43d1bd12ac70be64eb5a095f92e))
* **web:** drop the "Signed in as" heading from the Account page card ([#191](https://github.com/benweese/home-budget/issues/191)) ([27c5f5b](https://github.com/benweese/home-budget/commit/27c5f5b0fb231485a01a5e01b6fc17c9af72bbd7))
* **web:** keep the Ledger's day buttons in one row and level the day picker on a phone ([#188](https://github.com/benweese/home-budget/issues/188)) ([6487346](https://github.com/benweese/home-budget/commit/64873467fab6fd6df72bca3f85f42b7242b2a460))
* **web:** lay an envelope's facts out in columns on a phone ([#193](https://github.com/benweese/home-budget/issues/193)) ([563bbcc](https://github.com/benweese/home-budget/commit/563bbcc47defd553a0c19f03d9fe177992fbdbb5))
* **web:** Money movements person text, focus on width change, honest tests ([#184](https://github.com/benweese/home-budget/issues/184)) ([c5022db](https://github.com/benweese/home-budget/commit/c5022db5ca90a85f76d886998b23671f1332e58c))
* **web:** Settings Find keeps the connection in the page, counts what is drawn, focuses Change ([#186](https://github.com/benweese/home-budget/issues/186)) ([f0e8859](https://github.com/benweese/home-budget/commit/f0e885914fa0ef4b9395e235100161b50bafce85))
* **worker:** keep the status and host of a bank redirect, and retry once ([#182](https://github.com/benweese/home-budget/issues/182)) ([b1c706c](https://github.com/benweese/home-budget/commit/b1c706c00dd67437f124654a70b19e34df56e0f9))


### Documentation

* design research for the page redesigns ([#168](https://github.com/benweese/home-budget/issues/168)) ([f400d88](https://github.com/benweese/home-budget/commit/f400d88439e35d6a4a983cb39ea104246a74cba0))
* **readme:** add version, e2e and deploy badges ([#179](https://github.com/benweese/home-budget/issues/179)) ([0801b51](https://github.com/benweese/home-budget/commit/0801b510a12cc77c1ed4b97a31f2f82052bb2eef))
* **readme:** pin workflow badges to main, clearer alt text ([#180](https://github.com/benweese/home-budget/issues/180)) ([2662729](https://github.com/benweese/home-budget/commit/26627298c8be3de257af006d0c216de91a3a55e4))

## [0.5.0](https://github.com/benweese/home-budget/compare/v0.4.0...v0.5.0) (2026-12-06)


### Features

* admin-only Cards editor ([#133](https://github.com/benweese/home-budget/issues/133)) ([beb11ad](https://github.com/benweese/home-budget/commit/beb11adce746dfa8dcb7137c4e0f41764c56f93c))
* admin-only Money movements page ([#126](https://github.com/benweese/home-budget/issues/126)) ([ce0e1fd](https://github.com/benweese/home-budget/commit/ce0e1fd51e4b0429b67387c78e4f6eb776d6eb2d))
* admin-only Recurring items page ([#127](https://github.com/benweese/home-budget/issues/127)) ([c02f3c7](https://github.com/benweese/home-budget/commit/c02f3c7bdf5532c868780089e98f6e0e83b39e5b))
* admin-only Settings editor ([#130](https://github.com/benweese/home-budget/issues/130)) ([d0081bc](https://github.com/benweese/home-budget/commit/d0081bc8ce8ed3fd6322abdbce83ed41cc88fed3))
* ask "Also apply to N earlier entries?" when an alias is saved ([#148](https://github.com/benweese/home-budget/issues/148)) ([001cb54](https://github.com/benweese/home-budget/commit/001cb547eccf0e64cf3906e8d35bc1f13ecf8e4c))
* **core:** read a note's #tag as a word on the Money movements page ([#156](https://github.com/benweese/home-budget/issues/156)) ([79416cf](https://github.com/benweese/home-budget/commit/79416cf532c78700bb1cfaaa49d802dbe059b572))
* **core:** reconcile reads the Money movements table ([#131](https://github.com/benweese/home-budget/issues/131)) ([100a354](https://github.com/benweese/home-budget/commit/100a354805cff7dd9c04053bda90217f96a9a190))
* create, edit and close custom and fund envelopes ([#129](https://github.com/benweese/home-budget/issues/129)) ([3cd07e0](https://github.com/benweese/home-budget/commit/3cd07e00c3a4d8975fc78e61125609a09ce930c8))
* **web:** add an account page and a Log out link ([#140](https://github.com/benweese/home-budget/issues/140)) ([5253ae2](https://github.com/benweese/home-budget/commit/5253ae2116d7e1e46749776fe13bc528abea9d8d))
* **web:** move a transaction to another day by drag or key on the Ledger ([#142](https://github.com/benweese/home-budget/issues/142)) ([870f9cb](https://github.com/benweese/home-budget/commit/870f9cba05c608c2fcaef732b0417289791b1f4b))
* **web:** rearrange the dashboard cards by drag, buttons or keys, saved per person ([#144](https://github.com/benweese/home-budget/issues/144)) ([d9d654d](https://github.com/benweese/home-budget/commit/d9d654d7e7dcbe0326bfa619dc499be6e0517ac9))
* **worker:** add a Pull now button and wait longer for SimpleFIN ([#138](https://github.com/benweese/home-budget/issues/138)) ([44ef49a](https://github.com/benweese/home-budget/commit/44ef49a1680b6728825d7b5934184c9c5c38081a))
* **worker:** alert in Discord when a bank pull is overdue ([#158](https://github.com/benweese/home-budget/issues/158)) ([b024e67](https://github.com/benweese/home-budget/commit/b024e67dfaa58f8049efc8d4877063aa5332f43d))
* **worker:** post job results and crash alerts to a Discord webhook ([#154](https://github.com/benweese/home-budget/issues/154)) ([c8a9166](https://github.com/benweese/home-budget/commit/c8a91663a474f0cb9be1cb56f13a21ab1a689727))


### Bug fixes

* **core:** hold the weekly envelope money on Friday and count rolled charges in their week ([#146](https://github.com/benweese/home-budget/issues/146)) ([eb92a38](https://github.com/benweese/home-budget/commit/eb92a385e08b646ed9586ca875c41f162ccfab3a))
* **core:** keep a rolled charge's spend day while it is pending at the bank ([#147](https://github.com/benweese/home-budget/issues/147)) ([6f9e785](https://github.com/benweese/home-budget/commit/6f9e785d44676eb3f7019aaccabddf2f0b099116))
* **core:** keep weekend and holiday columns apart until the run has posted ([#143](https://github.com/benweese/home-budget/issues/143)) ([b84d780](https://github.com/benweese/home-budget/commit/b84d780eb25c2f38f19887d9aca06058f1c8e871))
* **core:** keep weekend columns apart until posted, and put the bank balance on its own day ([#134](https://github.com/benweese/home-budget/issues/134)) ([dc7cbf9](https://github.com/benweese/home-budget/commit/dc7cbf9f5f6a6163b410db3e6656bafd1a2d19cd))
* **core:** say the balance check isn't turned on yet ([#157](https://github.com/benweese/home-budget/issues/157)) ([3769ff6](https://github.com/benweese/home-budget/commit/3769ff63beeac2787f392b9ea28149665dbd2a58))
* **import:** ask the real database its counts with --command ([#132](https://github.com/benweese/home-budget/issues/132)) ([9c89b85](https://github.com/benweese/home-budget/commit/9c89b853993520a750290e3d2ce0fb42b517457c))
* **ledger:** let a locked bank line with no envelope take one, and keep unnamed lines' notes open ([#145](https://github.com/benweese/home-budget/issues/145)) ([3b96302](https://github.com/benweese/home-budget/commit/3b96302235b03725d50ef70a95062d607cdfc760))
* **ledger:** let a locked line with no name take a name and an envelope ([#149](https://github.com/benweese/home-budget/issues/149)) ([cf3cd98](https://github.com/benweese/home-budget/commit/cf3cd98e4fb1697d3ecfc3e4e77be96446b01c3c))
* **scripts:** security check ignores CORS headers on Access redirects ([#155](https://github.com/benweese/home-budget/issues/155)) ([3346964](https://github.com/benweese/home-budget/commit/3346964e3a6a949e1efa5894b444c814989424a8))
* **web:** line up Can I spend on two equal columns and level the Ledger bar ([#153](https://github.com/benweese/home-budget/issues/153)) ([2f3f664](https://github.com/benweese/home-budget/commit/2f3f66472b8cbb1e93e88313763729c84e09e08f))
* **web:** put Add an alias on the same row as Find ([#150](https://github.com/benweese/home-budget/issues/150)) ([ebb5265](https://github.com/benweese/home-budget/commit/ebb5265b74f40a77ae5b13ce4da1d060a1c1f6a9))
* **worker:** bring a stale bank balance forward by every Posted line after its day ([#139](https://github.com/benweese/home-budget/issues/139)) ([5a838f5](https://github.com/benweese/home-budget/commit/5a838f51bb17656fab33f395e327349f2c2ba021))
* **worker:** don't claim a pull when nothing is connected ([#141](https://github.com/benweese/home-budget/issues/141)) ([468af1d](https://github.com/benweese/home-budget/commit/468af1db2581848c701cc88292dc1b4730005eb4))


### Performance

* **core:** make the pull reconcile far cheaper in CPU ([#136](https://github.com/benweese/home-budget/issues/136)) ([cdb11cb](https://github.com/benweese/home-budget/commit/cdb11cb688a9df5e2615d62a91c87d305fd6a8e9))
* **core:** push into near-entry lists instead of copying them ([#152](https://github.com/benweese/home-budget/issues/152)) ([92007f7](https://github.com/benweese/home-budget/commit/92007f772f9ae8897f10da8a9e1f877f8d71ee3c))


### Reverts

* undo the weekend columns and bank-balance anchor change ([#134](https://github.com/benweese/home-budget/issues/134)) ([#137](https://github.com/benweese/home-budget/issues/137)) ([6527935](https://github.com/benweese/home-budget/commit/65279354328c71d4af98921635b9460d68604718))


### Documentation

* **deploy:** add the step that sets the household time zone ([#128](https://github.com/benweese/home-budget/issues/128)) ([75a356c](https://github.com/benweese/home-budget/commit/75a356c73c2740974cbeb2840a3648375a06399e))

## [0.4.0](https://github.com/benweese/home-budget/compare/v0.3.0...v0.4.0) (2026-12-05)


### Features

* admin-only Aliases page with what-a-Match-catches ([#111](https://github.com/benweese/home-budget/issues/111)) ([c80107a](https://github.com/benweese/home-budget/commit/c80107a90cb900e1844903b1040042608ed5c64e))
* avatars for people (inline badges, login buttons, header) ([#64](https://github.com/benweese/home-budget/issues/64)) ([9cf3457](https://github.com/benweese/home-budget/commit/9cf34570f4d36663eb1229322bc07a91e54e84ac))
* **core:** match the Ledger day lock against the bank balance ([#122](https://github.com/benweese/home-budget/issues/122)) ([2787a06](https://github.com/benweese/home-budget/commit/2787a06e1e34d64380bc0cfd2544d53bba682035))
* **core:** the Lynx Ledger view model (day columns, balances, danger list, locks) ([#91](https://github.com/benweese/home-budget/issues/91)) ([391cfef](https://github.com/benweese/home-budget/commit/391cfef14de91cd24ea12b665718973402910b5b))
* data side of avatars, admin phone link, tag spellings, Member pull facts and the set-aside check ([#61](https://github.com/benweese/home-budget/issues/61)) ([2cf5234](https://github.com/benweese/home-budget/commit/2cf52347906d2e79d6290a908a66095d91c48713))
* **demo:** a public demo mode that serves the built files only ([#102](https://github.com/benweese/home-budget/issues/102)) ([76b9b73](https://github.com/benweese/home-budget/commit/76b9b7373a20a0751b6c8ca0f777ea97c2cb8e0b))
* **demo:** the public demo follows today's date ([#105](https://github.com/benweese/home-budget/issues/105)) ([bf81b96](https://github.com/benweese/home-budget/commit/bf81b9600f70076df7abad713560015c1c3de5ca))
* desktop menu from the routes table, desktop-only card and layout links ([#72](https://github.com/benweese/home-budget/issues/72)) ([b324041](https://github.com/benweese/home-budget/commit/b3240413ae51413b32324e9904f3625c4567213c))
* edit, make private and remove transactions on the Lynx Ledger ([#97](https://github.com/benweese/home-budget/issues/97)) ([41aadff](https://github.com/benweese/home-budget/commit/41aadff4acbb4aed617ff029d888d8b4dae784c5))
* Help and Emergency pages with an "If it breaks" card ([#68](https://github.com/benweese/home-budget/issues/68)) ([915c2fd](https://github.com/benweese/home-budget/commit/915c2fd6096bd307fff7a03bd0692c466fa174e9))
* hourly job dispatcher (core logic + stub Worker wiring) ([#62](https://github.com/benweese/home-budget/issues/62)) ([d47e5aa](https://github.com/benweese/home-budget/commit/d47e5aad12b647accbf10f30c9d4e65425992468))
* **import:** export the checked import as a SQL dump for the real app ([#109](https://github.com/benweese/home-budget/issues/109)) ([c8c5640](https://github.com/benweese/home-budget/commit/c8c564071b64fe710e2a7de7f0355afe3744e696))
* **import:** load recent months from the Sheet and build older history from the bank file ([#104](https://github.com/benweese/home-budget/issues/104)) ([f1061df](https://github.com/benweese/home-budget/commit/f1061dfc626e58606322d36c62b9566c662ea0a2))
* **landing:** the Budget Bob landing page, always dark, on the app's tokens ([#114](https://github.com/benweese/home-budget/issues/114)) ([4eec731](https://github.com/benweese/home-budget/commit/4eec731db8e8cd7732c592ddb141fdc907ffd888))
* Move money form on Partner's page ([#66](https://github.com/benweese/home-budget/issues/66)) ([34a2f7b](https://github.com/benweese/home-budget/commit/34a2f7b8a7f7e397284424801f301ca9e6261547))
* one-time spreadsheet history import with a check, a review list and a reconcile compare ([#67](https://github.com/benweese/home-budget/issues/67)) ([2bcbe4c](https://github.com/benweese/home-budget/commit/2bcbe4cbb2d5f760a29932e3dc20b097f6740300))
* Reconcile lists and buttons, and undo after Add it, on the server ([#63](https://github.com/benweese/home-budget/issues/63)) ([1da2d3a](https://github.com/benweese/home-budget/commit/1da2d3a8a90aeb03219d6652b071e9925a475853))
* **settings:** connect SimpleFIN from an admin-only Settings page ([#95](https://github.com/benweese/home-budget/issues/95)) ([cb4ea89](https://github.com/benweese/home-budget/commit/cb4ea89beb5fe7409606e1d9b4ca65e9f6dfde7e))
* the Reconcile page for the admin ([#74](https://github.com/benweese/home-budget/issues/74)) ([9eeb9f4](https://github.com/benweese/home-budget/commit/9eeb9f43acdb7ffd4a28e65a179fd6d7c836e8df))
* Undo after Add it and a Recently added list on Partner's page ([#65](https://github.com/benweese/home-budget/issues/65)) ([4300edf](https://github.com/benweese/home-budget/commit/4300edff8de174c97bc6c182e32ee35dfd8d11bb))
* Undo, Recently added and moves through the local API ([#73](https://github.com/benweese/home-budget/issues/73)) ([a56f425](https://github.com/benweese/home-budget/commit/a56f425fa8dd9b3be42c101f7bd4a2f95384f86c))
* **web:** Budget Bob branding: name, icons, header mark, Cloudflare Access logos ([#113](https://github.com/benweese/home-budget/issues/113)) ([24a00aa](https://github.com/benweese/home-budget/commit/24a00aa94e7e1bc68474865f86882f9539455c23))
* **web:** dashboard in the Lynx Ledger look ([#115](https://github.com/benweese/home-budget/issues/115)) ([603792f](https://github.com/benweese/home-budget/commit/603792fe191eb423422035fee6c17fc6ee36bf20))
* **web:** envelope cards collapse on a phone, with the Open total ([#94](https://github.com/benweese/home-budget/issues/94)) ([eef5843](https://github.com/benweese/home-budget/commit/eef5843948c89f92022d745c85c430c95eca5aa1))
* **web:** outlined cards and field rhythm from the Ledger prototype ([#110](https://github.com/benweese/home-budget/issues/110)) ([6f9930a](https://github.com/benweese/home-budget/commit/6f9930a79552d538ebfc2641e693595372822d3f))
* **web:** Partner page layout, stacked envelope cards and Recently added rows ([#116](https://github.com/benweese/home-budget/issues/116)) ([196a88a](https://github.com/benweese/home-budget/commit/196a88af0deee03b564ad92f20dbd86de2c1df7b))
* **web:** The Lynx Ledger page, with adding a transaction ([#96](https://github.com/benweese/home-budget/issues/96)) ([0737606](https://github.com/benweese/home-budget/commit/0737606a8e2e5b239c62db6526608029359d5074))
* **web:** the page menu is one hamburger at every width ([#92](https://github.com/benweese/home-budget/issues/92)) ([3a7b1e4](https://github.com/benweese/home-budget/commit/3a7b1e473a0f819c0f6a627cdcf5a922d2963ab1))
* **web:** the public demo's Lynx Ledger follows today's date ([#112](https://github.com/benweese/home-budget/issues/112)) ([5b9be50](https://github.com/benweese/home-budget/commit/5b9be50264dd42ef2d4dc53ac9e5b5ad1186917b))
* **worker:** generate the demo and production deploy config ([#82](https://github.com/benweese/home-budget/issues/82)) ([28a1bb9](https://github.com/benweese/home-budget/commit/28a1bb949cc909e6c0b17cb319a0daae27f1d9b4))
* **worker:** keep and send the bank's posted day on entries ([#101](https://github.com/benweese/home-budget/issues/101)) ([b4f38f2](https://github.com/benweese/home-budget/commit/b4f38f2d581dc7da500a1226aa7df01bda1269d0))
* **worker:** make the job-health check real ([#123](https://github.com/benweese/home-budget/issues/123)) ([6005d76](https://github.com/benweese/home-budget/commit/6005d761313a005e4602684a00709596a14b6e7d))
* **worker:** nightly encrypted backup of the database to R2, with a restore runbook ([#93](https://github.com/benweese/home-budget/issues/93)) ([4a0fbae](https://github.com/benweese/home-budget/commit/4a0fbaedb2e09fc4b043bad38ac422f3aad2ba17))
* **worker:** optional custom domain in the generated deploy config ([#89](https://github.com/benweese/home-budget/issues/89)) ([478da21](https://github.com/benweese/home-budget/commit/478da21cf117361e7a0517270cf50f3e58631da5))
* **worker:** pull the bank four times a day and reconcile it ([#119](https://github.com/benweese/home-budget/issues/119)) ([707839a](https://github.com/benweese/home-budget/commit/707839a8161822e30420f590b6f76fa900990484))
* **worker:** security headers on every API answer and a deployed-site check ([#90](https://github.com/benweese/home-budget/issues/90)) ([66e213b](https://github.com/benweese/home-budget/commit/66e213b3178e9cfadc792621dc2608ada1974f98))
* **worker:** the Lynx Ledger saves to the server ([#120](https://github.com/benweese/home-budget/issues/120)) ([de7e489](https://github.com/benweese/home-budget/commit/de7e4895f697418868328c997b9158c6598cd08f))
* **worker:** verify the Cloudflare Access login token ([#80](https://github.com/benweese/home-budget/issues/80)) ([c1af701](https://github.com/benweese/home-budget/commit/c1af701e0181e4fdace15146d2407e2e112e57e3))


### Bug fixes

* **core:** place card lines on the bank's posted day ([#98](https://github.com/benweese/home-budget/issues/98)) ([e12fbe5](https://github.com/benweese/home-budget/commit/e12fbe5f526b8ac7414dec3b28b2a27b210ce0c0))
* **landing:** add a deploy script that finds Wrangler in the worker workspace ([#125](https://github.com/benweese/home-budget/issues/125)) ([342e130](https://github.com/benweese/home-budget/commit/342e130119a269008d23bab0977e2f6080e614e1))
* states and accessibility pass for Partner's page, the dashboard and Reconcile ([#76](https://github.com/benweese/home-budget/issues/76)) ([1612521](https://github.com/benweese/home-budget/commit/16125214b3541cda4e1714239c71e705f712e27d))
* Venmo notes are the member's, checking tile shows the bank balance, add_sanity_cap ([#60](https://github.com/benweese/home-budget/issues/60)) ([25c1a11](https://github.com/benweese/home-budget/commit/25c1a11df4de307dfa74cb45d4c6aff1a17aa245))
* **worker:** a failed job logs only the error class and code ([#88](https://github.com/benweese/home-budget/issues/88)) ([f03a4b2](https://github.com/benweese/home-budget/commit/f03a4b2853e1084594cb58629c97e129ffb9084a))


### Performance

* **core:** read entries once for the forecast and compare dates cheaply ([#108](https://github.com/benweese/home-budget/issues/108)) ([b7d17a2](https://github.com/benweese/home-budget/commit/b7d17a2a729ec064882b856b5e44e561a2dd803b))
* **worker:** send only the entries the pages can read in the snapshots ([#117](https://github.com/benweese/home-budget/issues/117)) ([133a241](https://github.com/benweese/home-budget/commit/133a2412867beea138e9ec60f810c1c251e36d45))


### Reverts

* remove the Claude Security plugin workflows ([#86](https://github.com/benweese/home-budget/issues/86)) ([5fc972e](https://github.com/benweese/home-budget/commit/5fc972e6f407ad445d11379baa3b9ad74de5a918))


### Documentation

* keep PR stacks at most three deep ([#87](https://github.com/benweese/home-budget/issues/87)) ([3eff48e](https://github.com/benweese/home-budget/commit/3eff48e32045174ba73e0477d9de62cbb6d47a51))
* the data model, roles and the now override ([#77](https://github.com/benweese/home-budget/issues/77)) ([a81787c](https://github.com/benweese/home-budget/commit/a81787c671f877259f28b1cb113642971c2aa2a8))
* user guide for Partner's page, and Help and Emergency in plain words ([#79](https://github.com/benweese/home-budget/issues/79)) ([d5708a3](https://github.com/benweese/home-budget/commit/d5708a3a6d91817a72fa8d6cd7f4a0d4cbc8856d))
* user guide for the dashboard and the Reconcile page ([#78](https://github.com/benweese/home-budget/issues/78)) ([ba358e9](https://github.com/benweese/home-budget/commit/ba358e9763dea787211e2721918c29dd8efa3830))

## [0.3.0](https://github.com/benweese/home-budget/compare/v0.2.0...v0.3.0) (2026-12-01)


### Features

* **core:** Partner's page view model and mock data source ([#51](https://github.com/benweese/home-budget/issues/51)) ([571e77b](https://github.com/benweese/home-budget/commit/571e77b50825b251c8ed1de6814f68522d8287c9))
* **core:** reconcile matching ([#43](https://github.com/benweese/home-budget/issues/43)) ([e351d2c](https://github.com/benweese/home-budget/commit/e351d2c8bf7d2319a1cfcb3d2d4d60ff93b75e21))
* **core:** reconcile roll forward and the pending lifecycle ([#47](https://github.com/benweese/home-budget/issues/47)) ([f5833ba](https://github.com/benweese/home-budget/commit/f5833ba68f7aa93eb8dd5d5edd02f27c82a931a0))
* **core:** reconcile weekend placement ([#45](https://github.com/benweese/home-budget/issues/45)) ([639e7fc](https://github.com/benweese/home-budget/commit/639e7fce5fa3f947bd0a07ddc1b30ff36644fffa))
* **core:** reconcile write plan ([#46](https://github.com/benweese/home-budget/issues/46)) ([13484fe](https://github.com/benweese/home-budget/commit/13484fe5c3b625f2504098e9f6ca2be16b87d28f))
* **core:** resolve bank lines and notes to canonical merchants ([#49](https://github.com/benweese/home-budget/issues/49)) ([1a12f76](https://github.com/benweese/home-budget/commit/1a12f76200ad29f5197bad7c58fa18eab1036ed9))
* **web:** data source backed by the local API, with the page write routes ([#57](https://github.com/benweese/home-budget/issues/57)) ([f27af48](https://github.com/benweese/home-budget/commit/f27af4804fca58fcec2079ab49a7d0a84b6c662a))
* **web:** Partner's page ([#52](https://github.com/benweese/home-budget/issues/52)) ([61471e2](https://github.com/benweese/home-budget/commit/61471e29674d2a0f0ec24ab1f07bcf64d2e0cd95))
* **web:** the admin dashboard (verdict, tiles, balance chart, add a charge, Switch page) ([#55](https://github.com/benweese/home-budget/issues/55)) ([c70b702](https://github.com/benweese/home-budget/commit/c70b702d45fdb0ab7feed49b4f5c6363ab13aada))
* **worker:** D1 schema, migrations and mock seed ([#50](https://github.com/benweese/home-budget/issues/50)) ([a8a6000](https://github.com/benweese/home-budget/commit/a8a6000874b346349aacd885b603ba5455965e87))
* **worker:** read API with roles and a server clock override ([#54](https://github.com/benweese/home-budget/issues/54)) ([243f7ce](https://github.com/benweese/home-budget/commit/243f7ce3c430ed5f514405ced98e77f8d7cc06d1))


### Documentation

* Phase 13 exit check and docs update ([#56](https://github.com/benweese/home-budget/issues/56)) ([c548632](https://github.com/benweese/home-budget/commit/c548632bb60b96b1221f3f192579c56a5f0bbf2d))

## [0.2.0](https://github.com/benweese/home-budget/compare/v0.1.1...v0.2.0) (2026-11-29)


### Features

* **core:** accounts list, transfer lines and the savings transfer check ([#41](https://github.com/benweese/home-budget/issues/41)) ([cf43d57](https://github.com/benweese/home-budget/commit/cf43d57277ef918a32a37c446385c61d991afe32))
* **core:** aliases, money movements and bank-line matching ([#40](https://github.com/benweese/home-budget/issues/40)) ([075a7ba](https://github.com/benweese/home-budget/commit/075a7bab1887cff2d202f41195c92787beff11b5))
* **core:** bank holidays and business days ([#30](https://github.com/benweese/home-budget/issues/30)) ([49bed45](https://github.com/benweese/home-budget/commit/49bed45f9155a3153ae31fd7add2d575a517be99))
* **core:** entry model ([#32](https://github.com/benweese/home-budget/issues/32)) ([cbca2c5](https://github.com/benweese/home-budget/commit/cbca2c5581b16bb7c47d778841936b9c3d04ced4))
* **core:** envelopes ([#35](https://github.com/benweese/home-budget/issues/35)) ([9d87826](https://github.com/benweese/home-budget/commit/9d87826ff9a4be4045d229e355b94217f17d9a79))
* **core:** household-time-zone dates and envelope weeks ([#28](https://github.com/benweese/home-budget/issues/28)) ([106d7fe](https://github.com/benweese/home-budget/commit/106d7fe8a8a5210dbc8bf5c256d199e6482c28a7))
* **core:** mortgage pot and lock window ([#34](https://github.com/benweese/home-budget/issues/34)) ([3766693](https://github.com/benweese/home-budget/commit/3766693ccfa40d593557abf06f02fae8128af7ce))
* **core:** note tags and envelope review nits ([#36](https://github.com/benweese/home-budget/issues/36)) ([fd403db](https://github.com/benweese/home-budget/commit/fd403dbf0e10cbf85a76aaf3df8488ec85b0d12c))
* **core:** owner rules and the Cards registry ([#33](https://github.com/benweese/home-budget/issues/33)) ([a4dccec](https://github.com/benweese/home-budget/commit/a4dcceca896db85bba4f2309cf1804db56758c33))
* **core:** schedule engine ([#31](https://github.com/benweese/home-budget/issues/31)) ([0949a5e](https://github.com/benweese/home-budget/commit/0949a5e246722052b111c1b57cb52bb815df79e0))
* **core:** spend check ([#37](https://github.com/benweese/home-budget/issues/37)) ([76c52d5](https://github.com/benweese/home-budget/commit/76c52d5f71e6d43519ce3784aac91c9c152659f7))
* **mocks:** the Addams household ([#38](https://github.com/benweese/home-budget/issues/38)) ([cef0a19](https://github.com/benweese/home-budget/commit/cef0a1992739e0bdb6165e521d6dd8df905a0d81))


### Documentation

* money rules (MR-###) with worked examples ([#39](https://github.com/benweese/home-budget/issues/39)) ([29ea123](https://github.com/benweese/home-budget/commit/29ea1237399353fb75c45c943c63e667d45b3508))

## [0.1.1](https://github.com/benweese/home-budget/compare/v0.1.0...v0.1.1) (2026-11-29)


### Documentation

* threat model skeleton ([#26](https://github.com/benweese/home-budget/issues/26)) ([f45431b](https://github.com/benweese/home-budget/commit/f45431bd4e26f60f6afdcb1b4591ea8947a85482))

## 0.1.0 (2026-11-27)


### Features

* Hono Worker and Preact app shell, served with Workers Static Assets ([#11](https://github.com/benweese/home-budget/issues/11)) ([0fe701d](https://github.com/benweese/home-budget/commit/0fe701dfcae0ccc7e1f07792ed9fe1ac7c8257b9))
* **ui-tokens:** Atkinson Hyperlegible Next and base styles for reader settings ([#10](https://github.com/benweese/home-budget/issues/10)) ([be31b0c](https://github.com/benweese/home-budget/commit/be31b0cf081ce36be19941e64496ec4c2d55f4cb))
* **ui-tokens:** dark design tokens with contrast tests ([#8](https://github.com/benweese/home-budget/issues/8)) ([11ec3ae](https://github.com/benweese/home-budget/commit/11ec3ae267a119b75fa915c71b8fc711c2dcfd4f))
* **web:** accessible component kit with browser tests and a gallery ([#15](https://github.com/benweese/home-budget/issues/15)) ([e707841](https://github.com/benweese/home-budget/commit/e707841abafe58892e1ffe8a01e06e8b40994a59))
* **web:** installable PWA manifest and icons ([#16](https://github.com/benweese/home-budget/issues/16)) ([82fd0e3](https://github.com/benweese/home-budget/commit/82fd0e389c315f800186260fce7ecd3504f96ada))


### Documentation

* VitePress docs site with ADRs, accessibility statement and devices ([#6](https://github.com/benweese/home-budget/issues/6)) ([2a7d120](https://github.com/benweese/home-budget/commit/2a7d120d4ccca2a044dbbe369a1a529f596e1185))
