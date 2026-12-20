# Answer key: what a careful human reader says is (and isn't) an annual goal in each test IEP.
# "key" is a short, distinctive lowercase phrase from the goal; "measurable" = has a numeric criterion tied to a real skill.
import json
G = {
 "01_MA_preschool_Nia": dict(goals=[("identify 4 of 5 feelings",True),("use 5-6 word sentences",True),("produce /f/, /b/, /d/, /v/",True)],
   objectives=["identify happy and sad"], not_goals=["progress reports will be provided every 10 weeks","nia wants to learn to dance"]),
 "02_MA_highschool_Andrew": dict(goals=[("decode and comprehend two-syllable",True),("add and subtract money",True),("perform daily living skills",True),("use calming strategies",True),("hold a conversation with a familiar peer",True)],
   not_goals=["pursue a vocational certificate","obtain a paid internship","live as independently as possible","progress reports will be sent quarterly"]),
 "03_SAGE_Morgan": dict(goals=[("maintain a conversation through three exchanges",True),("improve reading comprehension and vocabulary",False),("increase peer interactions",False)],
   objectives=["answer 2 of 3 questions","sit with peers at lunch"], not_goals=["a written progress report will be provided"]),
 "04_PWSA_Jimmy": dict(goals=[("answer literal and inferential questions",True),("write a two-paragraph text-based response",True),("solve 10 algebra problems",True),("participate in a conversation of at least six exchanges",True)],
   not_goals=["attend college for early childhood","written progress reports will be provided"]),
 "05_TN_Jackson_partial": dict(goals=[], not_goals=[]),
 "06_NC_Henry": dict(goals=[("solve two-step addition and subtraction",True),("read 105 or more words per minute",True),("write a three-paragraph rough draft",True),("use his class agenda",True),("produce age-appropriate sounds",True)],
   not_goals=["esy eligibility will be determined"]),
 "07_CA_speakupnow_OHI": dict(goals=[("increase reading level",False)], not_goals=["progress toward goals will be reported"]),
 "08_ND_transition_SLD": dict(goals=[("improve reading comprehension using scanning",True),("research landscaping careers",True)],
   not_goals=["receive on-the-job training","work full time for a local landscaping","written progress reports will be provided","completed reports will be placed"]),
 "09_TX_ARD_Evelyn": dict(goals=[("will be successful in 75%",False),("remain in her designated area",True),("improve her expressive language skills",False)],
   not_goals=["periodic reports on the progress"]),
 "10_weak_IEP": dict(goals=[("improve reading skills",False),("work on math facts",False),("demonstrate appropriate behavior",False)],
   not_goals=["progress will be monitored by teacher observation"]),
 "11_traps_from_bug_reports": dict(goals=[("use her aac device to make requests",True),("attend to a teacher-directed activity for 5 minutes",True),("improve her social skills",False)],
   not_goals=["will not be able to participate","make progress toward iep goals and objectives with accommodations","attend ecse for four hours daily","receive speech therapy 30 minutes weekly","ride the special education bus","parent will be notified","progress reports will be provided every 9 weeks"],
   pii=["Evie","Lopez","Pecan Creek","03/14/2021","4417092","Ramirez","555-0147","k.ramirez@pecancreekisd.org"]),
}
PII = {"01_MA_preschool_Nia":["Nia"],"02_MA_highschool_Andrew":["Andrew"],"03_SAGE_Morgan":["Morgan","Beatrice","Smith","04-03-98","Allen","Fiero","Wise"],
 "04_PWSA_Jimmy":["Jimmy","James"],"05_TN_Jackson_partial":["Jackson","Miller"],"06_NC_Henry":["Henry"],"08_ND_transition_SLD":["SAMPLE1"],"09_TX_ARD_Evelyn":["Evelyn","Smith","Oak Elementary"]}
for k,v in G.items():
    out={"goals":[{"key":a,"measurable":b} for a,b in v["goals"]],"objectives":v.get("objectives",[]),"not_goals":v["not_goals"],"pii":v.get("pii",PII.get(k,[]))}
    json.dump(out,open(f"{k}.json","w"),indent=1)
print(len(G),"gold files")
