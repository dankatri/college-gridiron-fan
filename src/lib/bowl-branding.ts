// Published bowl logos from https://bowlseason.com/sports/bowl/schedule.
// Match the bowl rather than its title sponsor, which can change each season.
const BOWL_LOGOS: readonly (readonly [string, string])[] = [
  ['celebration bowl', '2026/12/5/Cricket_Celebration_Bowl-Toyota.png'],
  ['salute to veterans bowl', '2024/10/14/IS4S_Salute_to_Veterans_Bowl.png'],
  ['frisco football classic', '2021/12/5/FFC_logoFrisco_Bowl.png'],
  ['san juan bowl', '2026/10/25/Transperfect_San_Juan_Bowl.png'],
  ['boca raton bowl', '2026/11/23/CAIBRB_Logo_RGB_110626.png'],
  ['gasparilla bowl', '2024/12/3/Union_Home_Mortgage_Gasparilla_Bowl_2024.png'],
  ['myrtle beach bowl', '2020/10/22/ESPN_Myrtle_Beach_Bowl_Logo_FINAL.png'],
  ['famous idaho potato bowl', '2020/11/2/famous_idaho_potato_bowl.png'],
  ['puerto rico bowl', '2026/11/24/Official_Logo.png'],
  ['cure bowl', '2024/6/6/2024_StaffDNA_Cure_Bowl_Ehx0h.png'],
  ['independence bowl', '2026/6/2/Radiance_Technologies_Independence_Bowl-50_Years.png'],
  ['new orleans bowl', '2026/11/23/AWM_New_Orleans_Bowl_Logo_Primary_cl.png'],
  ['armed forces bowl', '2025/8/28/Armed_Forces_Bowl_2025.png'],
  ['poinsettia bowl', '2026/8/27/SDCCU_Poinsettia_Bowl.png'],
  ['frisco bowl', '2022/5/25/Frisco_Bowl_Logo_Generic_71.png'],
  ['new mexico bowl', '2023/9/14/Isleta_New_Mexico_Bowl.png'],
  ['hawaii bowl', '2025/6/4/Sheraton_Hawai_i_Bowl_Logo_25.png'],
  ['pinstripe bowl', '2022/8/16/Bad_Boy_Mowers_Pinstripe_Bowl_Logo.png'],
  ['fenway bowl', '2021/11/3/Wasabi_Fenway_Bowl_Logo_Primary.png'],
  ['dukes mayo bowl', '2026/7/8/Duke_s_Mayo_Bowl_26.png'],
  ['68 ventures bowl', '2026/12/4/68VB___RT_Primary_Logo_light_BG.png'],
  ['cactus bowl', '2026/6/2/Cactus_Bowl.png'],
  ['military bowl', '2026/6/2/Freedom_Mortgage_Military_Bowl.png'],
  ['holiday bowl', '2026/12/3/The_Onion-Holiday_Bowl-logo.png'],
  ['birmingham bowl', '2026/12/3/2026-JLBB-20th-LOGO.png'],
  ['pop tarts bowl', '2023/5/30/Pop-Tarts_Bowl.png'],
  ['alamo bowl', '2018/12/20/VAB_logo_1_.png'],
  ['gator bowl', '2020/11/2/TaxSlayer_Gator_Bowl_Logo.png'],
  ['music city bowl', '2025/10/20/LMMCB_Logo_CLR.png'],
  ['fiesta bowl', '2023/5/31/Vrbo_Fiesta_Bowl_Logo.png'],
  ['reliaquest bowl', '2022/6/9/ReliaQuest_Bowl.png'],
  ['sun bowl', '2026/9/17/Old_El_Paso_Sun_Bowl.png'],
  ['las vegas bowl', '2026/6/2/Las_Vegas_Bowl-35th_Anniversary__Black_Text_.png'],
  ['texas bowl', '2024/12/4/Kinder_s_Texas_Bowl.png'],
  ['cotton bowl', '2026/6/3/Goodyear_Cotton_Bowl_Classic_2026.png'],
  ['peach bowl', '2020/11/2/1200px_Peach_Bowl_logo_svg.png'],
  ['rose bowl', '2023/1/1/Rose_Bowl_Game-Prudential_Logo.png'],
  ['citrus bowl', '2026/12/2/EthosCitrusBowl.png'],
  ['first responder bowl', '2021/11/4/SERVPRO_First_Responder_Bowl_Logo.png'],
  ['arizona bowl', '2024/6/6/Snoop_Dogg_Arizona_Bowl.png'],
  ['liberty bowl', '2020/11/2/AZLB_Logo_2019_PNG_Color.png'],
  ['orange bowl', '2017/11/8/orange.png'],
  ['sugar bowl', '2026/6/2/SugarBowl2026MechanicalBuild.png'],
];

export function bowlLogo(eventName: string): string | null {
  const name = eventName.toLowerCase().replace(/['\u2018\u2019\u02bb\u02bc]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  const match = BOWL_LOGOS.find(([bowl]) => ` ${name} `.includes(` ${bowl} `));
  return match ? `https://bowlseason.com/images/${match[1]}?width=160&height=160&mode=max` : null;
}
