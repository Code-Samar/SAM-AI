"""Hindi output for the symptom engine.

The engine always works in English (the doctor's summary, the AI prompt and the tests rely
on that). `localize()` translates only what the patient sees, by symptom / condition id where
it can, so labels inside questions and reasons come out right. Anything not listed here stays
in English rather than being guessed.
"""
from __future__ import annotations

import copy
import re

SYM = {
    "headache": "सिर दर्द", "dizziness": "चक्कर आना", "confusion": "उलझन / होश में कमी", "neck_stiffness": "गर्दन में अकड़न",
    "red_eye": "आँखें लाल", "eye_pain": "आँखों के पीछे दर्द", "watery_eyes": "आँखों से पानी आना", "blurred_vision": "धुंधला दिखना",
    "sore_throat": "गले में ख़राश", "runny_nose": "नाक बहना या बंद होना", "sneezing": "छींकें", "ear_pain": "कान में दर्द",
    "chest_pain": "सीने में दर्द", "breathless": "साँस फूलना", "cough": "खाँसी", "phlegm": "बलगम", "wheeze": "साँस में सीटी",
    "palpitations": "धड़कन तेज़ होना", "abdominal_pain": "पेट दर्द", "acidity": "एसिडिटी / सीने में जलन", "bloating": "पेट फूलना",
    "nausea": "जी मिचलाना", "vomiting": "उल्टी", "diarrhoea": "दस्त", "constipation": "कब्ज़", "blood_stool": "मल में ख़ून / काला मल",
    "jaundice": "आँखें या त्वचा पीली", "loss_appetite": "भूख न लगना", "burning_urination": "पेशाब में जलन",
    "frequent_urination": "बार-बार पेशाब आना", "period_pain": "माहवारी में दर्द", "irregular_periods": "अनियमित या रुकी माहवारी",
    "vaginal_discharge": "असामान्य सफ़ेद पानी", "back_pain": "कमर दर्द", "neck_pain": "गर्दन दर्द", "shoulder_pain": "कंधे में दर्द",
    "arm_pain": "बाँह में दर्द", "twitching": "मांसपेशियाँ फड़कना", "numbness": "सुन्नपन या झनझनाहट", "joint_pain": "जोड़ों में दर्द",
    "knee_pain": "घुटने में दर्द", "leg_swelling": "पैरों में सूजन", "leg_pain": "पैर में दर्द", "rash": "दाने / चकत्ते",
    "itching": "खुजली", "acne": "मुँहासे", "hair_fall": "बाल झड़ना", "fever": "बुखार", "chills": "ठंड लगना / कँपकँपी",
    "fatigue": "थकान / कमज़ोरी", "body_ache": "बदन दर्द", "weight_loss": "वज़न कम होना", "night_sweats": "रात में पसीना",
    "excessive_thirst": "बहुत प्यास लगना", "lump": "गाँठ या सूजन", "anxiety": "घबराहट / बेचैनी", "low_mood": "मन उदास रहना",
    "insomnia": "नींद न आना", "stress": "तनाव",
}

REGION = {
    "head": "सिर", "eyes": "आँखें", "ent": "कान, नाक और गला", "chest": "सीना और फेफड़े", "abdomen": "पेट",
    "pelvis": "पेशाब और महिला स्वास्थ्य", "back": "कमर और गर्दन", "arms": "कंधे और बाँहें", "legs": "पैर और जोड़",
    "skin": "त्वचा और बाल", "general": "पूरा शरीर", "mind": "मन और नींद",
}

COND = {  # id: (name, what it means, what helps)
    "common_cold": ("सर्दी-ज़ुकाम", "नाक और गले का वायरल इन्फ़ेक्शन। आम तौर पर 5 से 7 दिन में अपने-आप ठीक हो जाता है।",
                    "आराम, गर्म पानी/पेय और भाप लें। सर्दी में एंटीबायोटिक काम नहीं करती।"),
    "viral_fever": ("वायरल बुखार / फ़्लू", "आम वायरल इन्फ़ेक्शन, जिसमें कुछ दिन बुखार और बदन दर्द रहता है।",
                    "आराम करें, ख़ूब पानी पिएँ, बुखार में पैरासिटामोल। बुखार 2–3 दिन से ज़्यादा रहे तो ख़ून की जाँच करवाएँ।"),
    "dengue": ("डेंगू (संभव)", "मच्छर से फैलने वाला वायरल बुखार, बारिश के बाद भारत में आम। ख़ून की जाँच और निगरानी ज़रूरी है।",
               "डेंगू की जाँच (NS1 / CBC) करवाएँ। ख़ूब पानी पिएँ। आइबुप्रोफ़ेन और एस्पिरिन न लें।"),
    "malaria": ("मलेरिया (संभव)", "मच्छर से फैलने वाला इन्फ़ेक्शन, जिसमें कँपकँपी के साथ बुखार आता-जाता है।",
                "उसी दिन मलेरिया की जाँच करवाएँ। मलेरिया में डॉक्टर की लिखी दवा चाहिए।"),
    "typhoid": ("टाइफ़ॉइड (संभव)", "दूषित खाने या पानी से होने वाला बैक्टीरियल इन्फ़ेक्शन। बुखार कई दिनों में धीरे-धीरे बढ़ता है।",
                "ख़ून की जाँच के लिए डॉक्टर को दिखाएँ। टाइफ़ॉइड में डॉक्टर की चुनी एंटीबायोटिक चाहिए।"),
    "gastroenteritis": ("पेट का इन्फ़ेक्शन (गैस्ट्रोएंटेराइटिस)", "पेट और आँतों का इन्फ़ेक्शन, अक्सर खाने या पानी से। आम तौर पर 2–3 दिन में ठीक।",
                        "हर दस्त के बाद ORS, हल्का खाना। सबसे बड़ा ख़तरा शरीर में पानी की कमी है।"),
    "gastritis": ("एसिडिटी / गैस्ट्राइटिस", "पेट का ज़्यादा एसिड पेट या खाने की नली में जलन करता है।",
                  "थोड़ा-थोड़ा खाएँ, कम तीखा और कम तला खाना, खाने के 2 घंटे बाद तक न लेटें।"),
    "jaundice_hepatitis": ("पीलिया / लिवर इन्फ़ेक्शन (संभव)", "आँखों या त्वचा का पीलापन आम तौर पर बताता है कि लिवर में सूजन है, अक्सर वायरस से।",
                           "लिवर की जाँच के लिए डॉक्टर को दिखाएँ। शराब और बिना पर्चे की दवाओं से बचें।"),
    "uti": ("पेशाब का इन्फ़ेक्शन (UTI)", "मूत्राशय का इन्फ़ेक्शन। महिलाओं में ज़्यादा आम। सही एंटीबायोटिक चाहिए।",
            "ज़्यादा पानी पिएँ और पेशाब की जाँच के लिए डॉक्टर को दिखाएँ।"),
    "tension_headache": ("तनाव वाला सिर दर्द", "पट्टी जैसा सिर दर्द, जो तनाव, स्क्रीन, कम नींद या बैठने के ग़लत तरीके से होता है।",
                         "नींद, पानी, स्क्रीन से ब्रेक। ज़रूरत हो तो पैरासिटामोल।"),
    "migraine": ("माइग्रेन", "बार-बार होने वाला सिर दर्द, अक्सर एक तरफ़ धड़कता हुआ, कभी जी मिचलाने या रोशनी से परेशानी के साथ।",
                 "अँधेरे कमरे में आराम करें। सिर दर्द बार-बार हो तो डॉक्टर को दिखाएँ।"),
    "allergic_rhinitis": ("नाक की एलर्जी", "धूल, पराग या पालतू जानवरों से नाक की प्रतिक्रिया। बिना बुखार के छींकों के दौरे।",
                          "धूल जैसी चीज़ों से बचें। एंटीहिस्टामिन दवा मदद कर सकती है।"),
    "pharyngitis": ("गले का इन्फ़ेक्शन", "गले या टॉन्सिल का इन्फ़ेक्शन, आम तौर पर वायरल।",
                    "गुनगुने नमक-पानी से गरारे और ख़ूब पानी। तेज़ बुखार या टॉन्सिल पर मवाद हो तो डॉक्टर को दिखाएँ।"),
    "bronchitis": ("छाती का इन्फ़ेक्शन / ब्रोंकाइटिस", "साँस की नलियों में सूजन, अक्सर सर्दी के बाद। खाँसी 2–3 हफ़्ते रह सकती है।",
                   "डॉक्टर को दिखाएँ, ख़ासकर बुखार, रंगीन बलगम या साँस फूलने पर।"),
    "asthma": ("अस्थमा का दौरा", "साँस की नलियाँ सिकुड़ने से सीटी, खाँसी और साँस फूलना।",
               "अगर आपके पास रिलीवर इनहेलर है तो इस्तेमाल करें और आज ही डॉक्टर को दिखाएँ।"),
    "back_strain": ("कमर की मांसपेशी में खिंचाव", "कमर की मांसपेशी में खिंचाव, अक्सर भारी सामान उठाने, ग़लत तरीके से बैठने या देर तक बैठने से।",
                    "हल्का-फुल्का चलते-फिरते रहें, गर्म सेंक करें, भारी सामान न उठाएँ।"),
    "joint_problem": ("जोड़ों का दर्द (गठिया या खिंचाव)", "घुटनों या दूसरे जोड़ों में घिसाव, चोट या सूजन से दर्द।",
                      "जोड़ सूजे, लाल या सुबह अकड़े हों तो डॉक्टर को दिखाएँ।"),
    "shoulder_problem": ("कंधे में खिंचाव", "ज़्यादा इस्तेमाल या ग़लत मुद्रा से कंधे की मांसपेशी या नस में खिंचाव।",
                         "कंधे को आराम दें, गर्म सेंक, हल्की हरकत। गाँठ बढ़े तो डॉक्टर को दिखाएँ।"),
    "conjunctivitis": ("आँख का इन्फ़ेक्शन (कंजंक्टिवाइटिस)", "लाल, पानी वाली, खुजली वाली आँखें, अक्सर वायरल या एलर्जी से। आसानी से फैलता है।",
                       "आँखें छुएँ या मलें नहीं, बार-बार हाथ धोएँ, अलग तौलिया इस्तेमाल करें।"),
    "skin_allergy": ("त्वचा की एलर्जी या फंगल इन्फ़ेक्शन", "एलर्जी, एक्ज़िमा या फंगल इन्फ़ेक्शन से खुजली वाले दाने।",
                     "त्वचा को सूखा रखें, नए साबुन या क्रीम से बचें। फैले तो डॉक्टर को दिखाएँ।"),
    "high_sugar": ("ब्लड शुगर ज़्यादा (डायबिटीज़ संभव)", "ब्लड शुगर ज़्यादा होने पर बार-बार पेशाब, प्यास और थकान होती है।",
                   "ख़ाली पेट शुगर और HbA1c की जाँच करवाएँ।"),
    "anaemia": ("ख़ून की कमी (एनीमिया)", "आयरन या ख़ून की कमी से थकान, चक्कर और साँस फूलना।",
                "ख़ून की जाँच (CBC) करवाएँ। आयरन वाला खाना खाएँ।"),
    "anxiety": ("घबराहट / तनाव", "शरीर का अलार्म सिस्टम ज़रूरत से ज़्यादा काम करना। इससे धड़कन तेज़ और नींद ख़राब हो सकती है।",
                "डॉक्टर या काउंसलर से बात करने से मदद मिलती है। नियमित नींद और व्यायाम भी मदद करते हैं।"),
    "period_pain": ("माहवारी का दर्द", "माहवारी के आसपास पेट के निचले हिस्से में मरोड़ वाला दर्द।",
                    "गर्म सेंक और दर्द की दवा। अगर हर महीने दर्द बढ़ रहा हो तो स्त्री रोग विशेषज्ञ को दिखाएँ।"),
}

SAFETY = {  # id: (question, label)
    "headache": ("क्या सिर दर्द अचानक शुरू हुआ, या यह ज़िंदगी का सबसे तेज़ सिर दर्द है?", "अचानक या अब तक का सबसे तेज़ सिर दर्द"),
    "fever": ("क्या मसूड़ों या नाक से ख़ून आ रहा है, या त्वचा पर नए लाल धब्बे हैं?", "ख़ून आने या धब्बों के साथ बुखार (डेंगू संभव)"),
    "abdominal_pain": ("क्या दर्द बहुत तेज़ और लगातार है, या पेट सख़्त है और छूने पर दर्द होता है?", "बहुत तेज़ लगातार पेट दर्द"),
    "cough": ("क्या खाँसी में ख़ून आ रहा है?", "खाँसी में ख़ून"),
    "vomiting": ("क्या उल्टी में ख़ून है, या पानी भी पेट में नहीं टिक रहा?", "उल्टी में ख़ून या पानी भी न टिकना"),
    "diarrhoea": ("क्या पेशाब बहुत कम आ रहा है, या खड़े होने पर बहुत चक्कर आता है?", "पानी की कमी के लक्षण"),
    "back_pain": ("क्या जांघों के बीच सुन्नपन है, या पेशाब या मल रोकने में दिक्कत है?", "सुन्नपन या पेशाब पर नियंत्रण न होने के साथ कमर दर्द"),
    "leg_swelling": ("क्या सिर्फ़ एक पैर सूजा, दर्द वाला और गर्म है?", "एक पैर में दर्द वाली सूजन (ख़ून का थक्का संभव)"),
    "rash": ("क्या दाने बुखार के साथ तेज़ी से फैल रहे हैं, या होंठ या चेहरा सूज रहा है?", "तेज़ी से फैलते दाने या चेहरे पर सूजन"),
    "palpitations": ("क्या आप बेहोश हुए, या इसके साथ सीने में दर्द है?", "बेहोशी या सीने में दर्द के साथ तेज़ धड़कन"),
    "dizziness": ("क्या शरीर के एक तरफ़ कमज़ोरी, ज़ुबान लड़खड़ाना या चेहरा टेढ़ा होना है?", "लकवे के संभावित लक्षण"),
    "lump": ("क्या गाँठ तेज़ी से बढ़ रही है, सख़्त है, या 3 हफ़्ते से ज़्यादा से है?", "बढ़ती, सख़्त या पुरानी गाँठ"),
}

FIXED = {
    # urgency
    "Emergency": "आपातकाल", "See a doctor today": "आज डॉक्टर को दिखाएँ", "See a doctor soon": "जल्द डॉक्टर को दिखाएँ",
    "Self-care at home": "घर पर देखभाल",
    "Call 112 or 108, or go to the nearest emergency department now.": "112 या 108 पर कॉल करें, या अभी पास के इमरजेंसी विभाग जाएँ।",
    "See a doctor today. Book a same-day visit or start a video consult.": "आज डॉक्टर को दिखाएँ। आज की विज़िट बुक करें या वीडियो परामर्श शुरू करें।",
    "See a doctor in the next 1–3 days.": "अगले 1–3 दिन में डॉक्टर को दिखाएँ।",
    "You can likely look after this at home. See a doctor if it gets worse or doesn't improve.": "शायद आप घर पर ही इसकी देखभाल कर सकते हैं। बढ़े या ठीक न हो तो डॉक्टर को दिखाएँ।",
    # reasons
    "Fever for 3 days or more (dengue, malaria and typhoid need ruling out)": "3 दिन या ज़्यादा से बुखार (डेंगू, मलेरिया और टाइफ़ॉइड की जाँच ज़रूरी)",
    "Cough for more than 2 weeks: a doctor should check for TB (sputum test)": "2 हफ़्ते से ज़्यादा खाँसी: डॉक्टर को TB की जाँच (बलगम जाँच) करनी चाहिए",
    "Unexplained weight loss should always be checked": "बिना वजह वज़न कम होना हमेशा जाँचना चाहिए",
    "Fever in a baby under 1 year": "1 साल से छोटे बच्चे को बुखार",
    "Young child with fever, vomiting or loose motions": "छोटे बच्चे को बुखार, उल्टी या दस्त",
    "Heart condition with heart or breathing symptoms": "दिल की बीमारी के साथ दिल या साँस के लक्षण",
    "Asthma or lung condition with breathing symptoms": "अस्थमा या फेफड़ों की बीमारी के साथ साँस के लक्षण",
    "Diabetes makes infections and dehydration riskier": "डायबिटीज़ में इन्फ़ेक्शन और पानी की कमी ज़्यादा ख़तरनाक होती है",
    "Fever with weak immunity": "कमज़ोर इम्यूनिटी के साथ बुखार",
    "Pregnancy: a doctor should check before any medicine": "गर्भावस्था: कोई भी दवा लेने से पहले डॉक्टर को दिखाएँ",
    "Age 65+ with fever, dehydration or dizziness": "65+ उम्र में बुखार, पानी की कमी या चक्कर",
    "Kidney disease with fluid loss or swelling": "किडनी की बीमारी के साथ पानी की कमी या सूजन",
    "Add your symptoms to get a recommendation": "सलाह पाने के लिए अपने लक्षण जोड़ें",
    # warning-sign labels (safety rules)
    "Sudden confusion": "अचानक उलझन", "Yellow eyes or skin": "आँखें या त्वचा पीली",
    "Chest pain / pressure": "सीने में दर्द / दबाव", "Difficulty breathing": "साँस लेने में दिक्कत",
    "Possible stroke signs (face/arm/speech)": "लकवे के संभावित लक्षण (चेहरा/बाँह/बोली)",
    "Unconscious / fainting / unresponsive": "बेहोशी / जवाब न देना", "Seizure / fits": "दौरे / मिर्गी",
    "Severe bleeding / vomiting or coughing blood": "बहुत ख़ून बहना / उल्टी या खाँसी में ख़ून",
    "Suicidal thoughts / self-harm": "ख़ुद को नुकसान पहुँचाने के विचार",
    "Severe allergic reaction (throat/face swelling)": "गंभीर एलर्जी (गले/चेहरे पर सूजन)",
    "Poisoning / overdose": "ज़हर / दवा की ज़्यादा मात्रा",
    "Fever with stiff neck / severe sudden headache": "गर्दन अकड़ने के साथ बुखार / अचानक तेज़ सिर दर्द",
    "Bleeding or severe pain in pregnancy": "गर्भावस्था में ख़ून आना या तेज़ दर्द",
    "Severe abdominal pain": "बहुत तेज़ पेट दर्द",
    "High fever (≥103°F / 39.4°C) or fever > 3 days": "तेज़ बुखार (≥103°F / 39.4°C) या 3 दिन से ज़्यादा बुखार",
    "Black / bloody stool": "काला / ख़ून वाला मल",
    "Signs of dehydration (no urine, can't keep fluids)": "पानी की कमी के लक्षण (पेशाब न आना, पानी न टिकना)",
    "Fever in a baby under 3 months": "3 महीने से छोटे बच्चे को बुखार",
    # history factors
    "Age under 1 year": "उम्र 1 साल से कम", "Pregnant": "गर्भवती", "Diabetes": "डायबिटीज़", "Heart condition": "दिल की बीमारी",
    "Asthma / lung condition": "अस्थमा / फेफड़ों की बीमारी", "Kidney disease": "किडनी की बीमारी", "High blood pressure": "हाई BP",
    "Weak immunity (condition or medicine)": "कमज़ोर इम्यूनिटी (बीमारी या दवा से)",
    "Babies get sick faster. Fever in a baby needs a doctor quickly.": "छोटे बच्चे जल्दी बीमार होते हैं। बच्चे को बुखार हो तो जल्दी डॉक्टर को दिखाएँ।",
    "Young children are seen sooner, especially with fever, vomiting or loose motions.": "छोटे बच्चों को जल्दी दिखाना चाहिए, ख़ासकर बुखार, उल्टी या दस्त में।",
    "Infections and dehydration can be more serious after 65, so advice is one step more careful.": "65 के बाद इन्फ़ेक्शन और पानी की कमी ज़्यादा गंभीर हो सकती है, इसलिए सलाह और सावधान है।",
    "Many medicines are not safe in pregnancy, and some symptoms need a quicker check.": "गर्भावस्था में कई दवाएँ सुरक्षित नहीं होतीं, और कुछ लक्षणों की जल्दी जाँच ज़रूरी है।",
    "Infections, especially urine and skin infections, can be more serious. Check your sugar if unwell.": "इन्फ़ेक्शन, ख़ासकर पेशाब और त्वचा के, ज़्यादा गंभीर हो सकते हैं। तबीयत ख़राब हो तो शुगर जाँचें।",
    "Chest discomfort, breathlessness or a racing heartbeat should be checked the same day.": "सीने में बेचैनी, साँस फूलना या तेज़ धड़कन उसी दिन जाँचनी चाहिए।",
    "Cough, wheeze or breathlessness can get worse quickly.": "खाँसी, सीटी या साँस फूलना जल्दी बढ़ सकता है।",
    "Dehydration and some painkillers can harm the kidneys.": "पानी की कमी और कुछ दर्द की दवाएँ किडनी को नुकसान पहुँचा सकती हैं।",
    "Severe headache or dizziness should be checked with a BP reading.": "तेज़ सिर दर्द या चक्कर में BP नापकर देखना चाहिए।",
    "Infections can spread faster, so fever needs a doctor sooner.": "इन्फ़ेक्शन तेज़ी से फैल सकता है, इसलिए बुखार में जल्दी डॉक्टर को दिखाएँ।",
    "Taken into account for any medicine advice.": "दवा की हर सलाह में इसका ध्यान रखा गया है।",
    # score
    "Symptoms": "लक्षण", "How long": "कितने दिन से", "How bad": "कितना तेज़", "Health profile": "स्वास्थ्य प्रोफ़ाइल",
    "Follow-up answers": "सवालों के जवाब",
    "Add your symptoms to begin.": "शुरू करने के लिए लक्षण जोड़ें।",
    "Tell us how long and how bad each symptom is.": "बताइए हर लक्षण कितने दिन से है और कितना तेज़ है।",
    "Answer the follow-up questions for a sharper result.": "बेहतर नतीजे के लिए सवालों के जवाब दें।",
    "Good detail. Your result is as accurate as this check can be.": "अच्छी जानकारी। यह नतीजा इस जाँच में जितना सही हो सकता है, उतना है।",
    # questions
    "How long a symptom lasts changes what is likely and how soon you should be seen.": "लक्षण कितने दिन से है, इससे पता चलता है कि क्या हो सकता है और कितनी जल्दी दिखाना है।",
    "Severe symptoms are seen sooner.": "तेज़ लक्षणों को जल्दी दिखाना चाहिए।",
    "Today": "आज से", "1–3 days": "1–3 दिन", "4–7 days": "4–7 दिन", "1–2 weeks": "1–2 हफ़्ते", "More than 2 weeks": "2 हफ़्ते से ज़्यादा",
    "Mild": "हल्का", "Moderate": "मध्यम", "Severe": "तेज़",
    "Strong fit": "काफ़ी मेल खाता है", "Possible fit": "मेल खा सकता है", "Weak fit": "कम मेल खाता है",
    "These are possible explanations, not a diagnosis. Only a doctor can diagnose you.": "ये संभावित कारण हैं, निदान नहीं। सिर्फ़ डॉक्टर ही निदान कर सकते हैं।",
    # departments
    "General Medicine": "जनरल मेडिसिन", "Cardiology": "हृदय रोग (कार्डियोलॉजी)", "Pulmonology": "फेफड़ा रोग (पल्मोनोलॉजी)",
    "Gastroenterology": "पेट रोग (गैस्ट्रोएंटेरोलॉजी)", "Orthopedics": "हड्डी रोग (ऑर्थोपेडिक्स)", "Dermatology": "त्वचा रोग (डर्मेटोलॉजी)",
    "ENT": "कान-नाक-गला (ENT)", "Ophthalmology": "नेत्र रोग", "Neurology": "न्यूरोलॉजी", "Obstetrics & Gynecology": "स्त्री रोग",
    "Pediatrics": "बाल रोग", "Psychiatry": "मानसिक स्वास्थ्य", "Urology": "मूत्र रोग (यूरोलॉजी)", "Endocrinology": "एंडोक्राइनोलॉजी",
    "Dental": "दाँत",
}

_LABEL_TO_ID: dict[str, str] = {}
_COND_NAME_TO_ID: dict[str, str] = {}
_SAFETY_LABEL: dict[str, str] = {}


def _init():
    if _LABEL_TO_ID:
        return
    from . import symptoms as s
    for x in s.SYMPTOMS:
        _LABEL_TO_ID[x.label.lower()] = x.id
    for c in s.CONDITIONS:
        _COND_NAME_TO_ID[c.name.lower()] = c.id
    for sid, (_, _, label) in s.SAFETY_QS.items():
        if sid in SAFETY:
            _SAFETY_LABEL[label] = SAFETY[sid][1]


def sym_label(label: str) -> str:
    sid = _LABEL_TO_ID.get(label.lower())
    return SYM.get(sid, label) if sid else label


def duration(en: str | None) -> str | None:
    if not en:
        return en
    if en == "Less than a day":
        return "एक दिन से कम"
    m = re.match(r"(?:About )?(\d+) (day|week|month)s?$", en)
    if not m:
        return en
    n, unit = m.group(1), {"day": "दिन", "week": "हफ़्ते", "month": "महीने"}[m.group(2)]
    return f"{'लगभग ' if en.startswith('About') else ''}{n} {unit}"


def text(en: str) -> str:
    """Translate one sentence the engine produced, including the templated ones."""
    if en in FIXED:
        return FIXED[en]
    if en in _SAFETY_LABEL:
        return _SAFETY_LABEL[en]
    m = re.match(r"Warning sign: (.+)$", en)
    if m:
        return f"ख़तरे का लक्षण: {text(m.group(1))}"
    m = re.match(r"(.+) is severe$", en)
    if m:
        return f"{sym_label(m.group(1))} तेज़ है"
    m = re.match(r"(.+) for ((?:about )?\d+ (?:days?|weeks?|months?)|less than a day)$", en)
    if m and m.group(1).lower() in _LABEL_TO_ID:
        d = m.group(2)
        return f"{sym_label(m.group(1))}, {duration(d[0].upper() + d[1:])} से"
    m = re.match(r"Symptoms fit (.+), which needs a doctor$", en)
    if m:
        cid = _COND_NAME_TO_ID.get(m.group(1))
        return f"लक्षण {COND[cid][0] if cid in COND else m.group(1)} से मेल खाते हैं, जिसमें डॉक्टर ज़रूरी हैं"
    m = re.match(r"You said no (.+), which makes this less likely\.$", en)
    if m:
        return f"आपने कहा {sym_label(m.group(1))} नहीं है, इसलिए इसकी संभावना कम है।"
    m = re.match(r"Usually lasts at least (\d+) days before it is suspected\.$", en)
    if m:
        return f"इस पर शक आम तौर पर कम से कम {m.group(1)} दिन बाद होता है।"
    m = re.match(r"Usually better within (\d+) days, so something else may be going on\.$", en)
    if m:
        return f"आम तौर पर {m.group(1)} दिन में ठीक हो जाता है, इसलिए कुछ और भी हो सकता है।"
    m = re.match(r"Age (\d+)$", en)
    if m:
        return f"उम्र {m.group(1)}"
    m = re.match(r"Allergy: (.+)$", en)
    if m:
        return f"एलर्जी: {m.group(1)}"
    return en


def _sym(o: dict) -> dict:
    o["label"] = SYM.get(o["id"], o["label"])
    o["region_label"] = REGION.get(o.get("region"), o.get("region_label"))
    o["duration_label"] = duration(o.get("duration_label"))
    return o


def localize(result: dict, lang: str | None) -> dict:
    if lang != "hi":
        return result
    _init()
    r = copy.deepcopy(result)
    r["symptoms"] = [_sym(x) for x in r["symptoms"]]
    r["absent"] = [_sym(x) for x in r["absent"]]
    for f in r["history"].get("factors", []):
        f["label"], f["effect"] = text(f["label"]), text(f["effect"])
    for q in r["questions"]:
        kind, _, sid = q["id"].partition(":")
        name = SYM.get(sid, "")
        if kind == "safe" and sid in SAFETY:
            q["text"] = SAFETY[sid][0]
            q["why"] = f"{name} से जुड़े ख़तरे के लक्षण की जाँच।"
        elif kind == "dur":
            q["text"] = f"{name} कितने दिन से है?"
        elif kind == "sev":
            q["text"] = f"{name} कितना तेज़ है?"
        elif kind == "sym":
            q["text"] = f"क्या आपको {name} भी है?"
            m = re.match(r"Helps check whether it could be (.+)\.$", q.get("why", ""))
            if m:
                cid = _COND_NAME_TO_ID.get(m.group(1))
                q["why"] = f"इससे पता चलता है कि कहीं यह {COND[cid][0] if cid in COND else m.group(1)} तो नहीं।"
        if q.get("why") in FIXED:
            q["why"] = FIXED[q["why"]]
        for o in q.get("options", []) or []:
            o["label"] = FIXED.get(o["label"], o["label"])
    for e in r["explanations"]:
        if e["id"] in COND:
            e["name"], e["plain"], e["advice"] = COND[e["id"]]
        e["matched"] = [sym_label(x) for x in e.get("matched", [])]
        e["missing_labels"] = [sym_label(x) for x in e.get("missing_labels", [])]
        e["notes"] = [text(n) for n in e.get("notes", [])]
        e["department"] = FIXED.get(e.get("department"), e.get("department"))
        e["fit_label"] = FIXED.get(e.get("fit_label"), e.get("fit_label"))
    t = r["triage"]
    t["label"], t["action"] = text(t["label"]), text(t["action"])
    for x in t["reasons"]:
        x["text"] = text(x["text"])
    t["department_name"] = FIXED.get(t.get("department_name"), t.get("department_name"))
    sc = r["score"]
    for p in sc["parts"]:
        p["label"] = FIXED.get(p["label"], p["label"])
    sc["hint"] = FIXED.get(sc["hint"], sc["hint"])
    r["safety_checked"] = [_SAFETY_LABEL.get(s[0].upper() + s[1:], s) for s in r["safety_checked"]]
    r["disclaimer"] = FIXED.get(r["disclaimer"], r["disclaimer"])
    return r


def localize_catalog(cat: dict, lang: str | None) -> dict:
    if lang != "hi":
        return cat
    c = copy.deepcopy(cat)
    for r in c["regions"]:
        r["label"] = REGION.get(r["id"], r["label"])
    for s in c["symptoms"]:
        s["en"] = s["label"]  # keep English so search works in both languages
        s["label"] = SYM.get(s["id"], s["label"])
    for d in c["duration_options"]:
        d["label"] = FIXED.get(d["label"], d["label"])
    return c
